import express from 'express';
import { sendError } from '../lib/apiError.js';
import { parseMacroRegistry } from '../lib/latexMacros.js';
import prisma from '../lib/db.js';
import { authenticate } from '../middleware/auth.js';
import {
  ALLOWED_WORKSPACE_SETTINGS_KEYS,
  DEFAULT_DARK_THEME,
  DEFAULT_LIGHT_THEME,
  PROTECTED_SETTINGS_KEYS,
  canManageWorkspace,
  getCurrentMembership,
  getCurrentOrganization,
  hasPermission,
  sanitizeThemePalette,
  serializeOrganization,
  upsertThemeSettingsPrivileged,
} from '../lib/organization.js';
import {
  normalizeProblemIdPolicy,
  normalizeProblemIdPrefix,
  regenerateProblemDisplayIds,
} from '../lib/problemIds.js';
import { domainIndex, emailIndex, encryptedJsonWrite } from '../lib/security.js';
import {
  MAX_ATTACHMENT_BYTES,
  attachmentQuotaBytes,
  organizationAttachmentBytes,
} from '../lib/attachments.js';
import {
  availableTournamentCodeHash,
  sendTournamentCodeError,
  settingsWithTournamentCode,
} from '../lib/tournamentCodes.js';
import {
  DISCORD_COLORS,
  normalizeDiscordEventMap,
  postToDiscordWebhook,
} from '../lib/discord.js';
import { countProblemsByTag } from '../lib/tagCounts.js';

const router = express.Router();

const requireWorkspacePermission = (permission) => async (req, res, next) => {
  const membership = await getCurrentMembership(prisma, req.userId);
  if (
    !membership ||
    membership.status !== 'approved' ||
    !hasPermission(membership, membership.organization, permission)
  ) {
    return sendError(
      res,
      403,
      'YOU_DO_NOT_HAVE_ACCESS_TO_THIS_ACTION',
      'You do not have access to this action.'
    );
  }
  next();
};

const normalizeDiscordSettings = (input, previous = {}) => {
  const source = input && typeof input === 'object' ? input : {};
  const prev = previous && typeof previous === 'object' ? previous : {};
  const webhookUrl =
    source.webhookUrl !== undefined
      ? String(source.webhookUrl || '').trim()
      : String(prev.webhookUrl || '').trim();
  if (
    webhookUrl &&
    !/^https:\/\/(discord|canary\.discord|ptb\.discord)\.com\/api\/webhooks\//.test(webhookUrl)
  ) {
    return { error: 'Webhook URL must start with https://discord.com/api/webhooks/' };
  }
  const enabled =
    source.enabled !== undefined ? Boolean(source.enabled) && Boolean(webhookUrl) : Boolean(webhookUrl);
  return {
    value: {
      enabled,
      webhookUrl,
      events: normalizeDiscordEventMap(source.events, prev.events || {}),
    },
  };
};

const normalizeDiscussionsSettings = (input, previous = {}) => {
  const source = input && typeof input === 'object' ? input : {};
  const prev = previous && typeof previous === 'object' ? previous : {};
  const raw =
    source.archiveAfterDays !== undefined
      ? Number(source.archiveAfterDays)
      : Number(prev.archiveAfterDays);
  return { archiveAfterDays: [3, 7, 14].includes(raw) ? raw : 7 };
};

const mergeWorkspaceSettings = (current, incoming) => {
  const next = { ...(current && typeof current === 'object' ? current : {}) };
  for (const key of ALLOWED_WORKSPACE_SETTINGS_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(incoming, key)) continue;
    const value = incoming[key];
    if (key === 'discord') {
      const normalized = normalizeDiscordSettings(value, next.discord || {});
      if (normalized.error) return normalized;
      next.discord = normalized.value;
    } else if (key === 'discussions') {
      next.discussions = normalizeDiscussionsSettings(value, next.discussions || {});
    } else if (
      ['requireEndorsements', 'unresolvedBlocksReady', 'sharpCorners', 'scoutQueuedWorkEnabled'].includes(
        key
      )
    ) {
      next[key] = Boolean(value);
    } else if (key === 'memberOnboarding') {
      if (value && typeof value === 'object' && !Array.isArray(value)) next[key] = { ...value };
    } else {
      next[key] = value;
    }
  }
  return { value: next };
};

const currentOrganizationForParam = async (req, res) => {
  const organization = await getCurrentOrganization(prisma, req.userId);
  if (organization.id !== req.params.id) {
    sendError(res, 403, 'TEAM_ACCESS_REQUIRED', 'Team access required.');
    return null;
  }
  return organization;
};

const handleTransferOwnership = async (req, res) => {
  try {
    const currentUserId = req.userId || req.user?.id;
    const organization = await getCurrentOrganization(prisma, currentUserId);
    if (!organization) {
      return sendError(res, 404, 'ORGANIZATION_NOT_FOUND', 'Organization not found.');
    }

    if (req.params.id && organization.id !== req.params.id) {
      return sendError(res, 403, 'TEAM_ACCESS_REQUIRED', 'Team access required.');
    }

    const currentOwnerId = organization.settings?.creatorUserId || organization.ownerId;
    if (!currentOwnerId || currentOwnerId !== currentUserId) {
      return sendError(
        res,
        403,
        'ONLY_OWNER_CAN_TRANSFER_OWNERSHIP',
        'Only the current workspace owner can transfer ownership.'
      );
    }

    const targetUserId = req.body?.targetUserId || req.body?.newOwnerUserId || req.body?.userId;
    if (!targetUserId) {
      return sendError(res, 400, 'TARGET_USER_REQUIRED', 'Target user ID is required.');
    }
    if (targetUserId === currentUserId) {
      return sendError(res, 400, 'CANNOT_TRANSFER_TO_SELF', 'Cannot transfer ownership to yourself.');
    }

    const targetMembership = await prisma.organizationMembership.findFirst({
      where: { organizationId: organization.id, userId: targetUserId },
    });
    if (!targetMembership || targetMembership.status !== 'approved') {
      return sendError(
        res,
        400,
        'TARGET_USER_NOT_APPROVED_MEMBER',
        'Target user must be an approved member of the workspace.'
      );
    }

    // Elevate target user to prose_manager if not already
    if (targetMembership.role !== 'prose_manager') {
      await prisma.organizationMembership.update({
        where: { id: targetMembership.id },
        data: { role: 'prose_manager' },
      });
    }

    // Ensure former owner remains prose_manager to prevent orphaned orgs
    const ownerMembership = await prisma.organizationMembership.findFirst({
      where: { organizationId: organization.id, userId: currentUserId },
    });
    if (ownerMembership && ownerMembership.role !== 'prose_manager') {
      await prisma.organizationMembership.update({
        where: { id: ownerMembership.id },
        data: { role: 'prose_manager' },
      });
    }

    const targetUser = await prisma.user.findUnique({
      where: { id: targetUserId },
      select: { email: true },
    });

    const nextSettings = {
      ...(organization.settings || {}),
      creatorUserId: targetUserId,
      ...(targetUser?.email ? { creatorEmailHash: emailIndex(targetUser.email) } : {}),
    };

    const updatedOrg = await prisma.organization.update({
      where: { id: organization.id },
      data: { settings: nextSettings },
      include: { themeSettings: true },
    });

    await prisma.securityAuditLog
      .create({
        data: {
          organizationId: organization.id,
          actorUserId: currentUserId,
          targetUserId,
          severity: 'critical',
          eventType: 'ownership_transferred',
          message: `Workspace ownership transferred to member ${targetUserId}`,
          metadata: { previousOwnerId: currentUserId, newOwnerId: targetUserId },
        },
      })
      .catch(() => {});

    return res.json({
      success: true,
      message: 'Workspace ownership transferred successfully.',
      organization: serializeOrganization(updatedOrg, { canManage: true }),
    });
  } catch (error) {
    console.error('POST /organizations/transfer-ownership error:', error);
    return sendError(res, 500, 'FAILED_TO_TRANSFER_OWNERSHIP', 'Failed to transfer ownership.');
  }
};

router.post('/transfer-ownership', authenticate, handleTransferOwnership);
router.post('/:id/transfer-ownership', authenticate, handleTransferOwnership);
router.get('/current', authenticate, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: {
        activeOrganizationId: true,
        organizationMemberships: { select: { organizationId: true, status: true } },
      },
    });
    if (!user?.activeOrganizationId) return res.json(null);
    const membership = user.organizationMemberships.find(
      (entry) => entry.organizationId === user.activeOrganizationId
    );
    if (membership?.status !== 'approved') return res.json(null);
    const organization = await getCurrentOrganization(prisma, req.userId);
    const currentMembership = await getCurrentMembership(prisma, req.userId);
    res.json(
      serializeOrganization(organization, {
        canManage: canManageWorkspace(currentMembership, organization),
      })
    );
  } catch (error) {
    console.error('GET /organizations/current error:', error);
    sendError(res, 500, 'FAILED_TO_LOAD_ORGANIZATION', 'Failed to load organization.');
  }
});

// Attachment storage for this workspace, read on demand by Settings → Plan.
// Kept off GET /organizations/current so every page load does not pay for the
// aggregate, and manager-gated because only a manager can change the quota.
router.get('/:id/storage', authenticate, requireWorkspacePermission('workspace.settings'), async (req, res) => {
  try {
    const currentOrganization = await currentOrganizationForParam(req, res);
    if (!currentOrganization) return;
    res.json({
      usedBytes: await organizationAttachmentBytes(currentOrganization.id),
      quotaBytes: attachmentQuotaBytes(currentOrganization),
      maxAttachmentBytes: MAX_ATTACHMENT_BYTES,
    });
  } catch (error) {
    console.error('GET /organizations/:id/storage error:', error);
    sendError(res, 500, 'FAILED_TO_LOAD_STORAGE', 'Failed to load storage usage.');
  }
});

router.get('/:id/tag-counts', authenticate, requireWorkspacePermission('workspace.settings'), async (req, res) => {
  try {
    const currentOrganization = await currentOrganizationForParam(req, res);
    if (!currentOrganization) return;
    const problems = await prisma.problem.findMany({
      where: { organizationId: currentOrganization.id, stage: { not: 'Archived' } },
      select: { topics: true },
    });
    res.json(countProblemsByTag(problems));
  } catch (error) {
    console.error('GET /organizations/:id/tag-counts error:', error);
    sendError(res, 500, 'FAILED_TO_LOAD_TAG_COUNTS', 'Failed to load tag counts.');
  }
});

router.patch('/:id/settings', authenticate, requireWorkspacePermission('workspace.settings'), async (req, res) => {
  try {
    const currentOrganization = await currentOrganizationForParam(req, res);
    if (!currentOrganization) return;
    const {
      name,
      shortName,
      logoUrl,
      allowedEmailDomains,
      customEmails,
      tournamentCode,
      topics,
      roundTypes,
      answerTypes,
      tagGroups,
      defaultPageAccess,
      minimumAcceptedProblems,
      settings,
      requireEndorsements,
      unresolvedBlocksReady,
    } = req.body;
    if (settings !== undefined && (!settings || typeof settings !== 'object' || Array.isArray(settings))) {
      return sendError(res, 400, 'INVALID_SETTINGS_PAYLOAD', 'Settings must be an object.');
    }
    const incomingSettings = settings && typeof settings === 'object' ? settings : {};
    const blockedKeys = PROTECTED_SETTINGS_KEYS.filter((key) =>
      Object.prototype.hasOwnProperty.call(incomingSettings, key)
    );
    if (blockedKeys.length) {
      return sendError(
        res,
        400,
        'PROTECTED_SETTINGS_KEYS',
        `These settings cannot be changed here: ${blockedKeys.join(', ')}.`
      );
    }
    const settingsPatch = { ...incomingSettings };
    if (requireEndorsements !== undefined) settingsPatch.requireEndorsements = requireEndorsements;
    if (unresolvedBlocksReady !== undefined) settingsPatch.unresolvedBlocksReady = unresolvedBlocksReady;
    const hasSettingsPatch =
      settings !== undefined || requireEndorsements !== undefined || unresolvedBlocksReady !== undefined;
    const data = {};
    if (name !== undefined) data.name = String(name).trim();
    if (shortName !== undefined) data.shortName = String(shortName).trim();
    if (logoUrl !== undefined) data.logoUrl = logoUrl ? String(logoUrl).trim() : null;
    if (allowedEmailDomains !== undefined) {
      const domains = Array.isArray(allowedEmailDomains)
        ? allowedEmailDomains.map((d) => String(d).trim().replace(/^@/, '').toLowerCase()).filter(Boolean)
        : [];
      const encrypted = encryptedJsonWrite(domains);
      data.allowedEmailDomains = encrypted.ciphertext ? [] : domains;
      data.allowedEmailDomainHashes = domains.map(domainIndex);
      data.allowedEmailDomainsCiphertext = encrypted.ciphertext;
    }
    if (customEmails !== undefined) {
      const emails = Array.isArray(customEmails)
        ? customEmails.map((email) => String(email).trim().toLowerCase()).filter(Boolean)
        : [];
      const encrypted = encryptedJsonWrite(emails);
      data.customEmailHashes = emails.map(emailIndex);
      data.customEmailsCiphertext = encrypted.ciphertext;
    }
    let nextSettings = null;
    if (hasSettingsPatch) {
      const merged = mergeWorkspaceSettings(currentOrganization.settings || {}, settingsPatch);
      if (merged.error) {
        return sendError(res, 400, 'INVALID_DISCORD_WEBHOOK_URL', merged.error);
      }
      nextSettings = merged.value;
    }
    if (tournamentCode !== undefined && tournamentCode) {
      data.tournamentCodeHash = await availableTournamentCodeHash(prisma, tournamentCode, {
        excludeOrganizationId: currentOrganization.id,
      });
      data.inviteCode = null;
      nextSettings = settingsWithTournamentCode(
        nextSettings || currentOrganization.settings || {},
        tournamentCode
      );
    }
    if (topics !== undefined) {
      data.topics = Array.isArray(topics) ? topics.map((t) => String(t).trim()).filter(Boolean) : [];
    }
    /* Workspace LaTeX macros are author-supplied text that lands in a compile
       preamble, so they are validated here rather than trusted from the client.
       Invalid definitions are rejected with the reason instead of silently
       dropped — a director needs to know why \\foo didn't take. */
    if (nextSettings && nextSettings.latexMacros !== undefined) {
      const { definitions, errors } = parseMacroRegistry(nextSettings.latexMacros);
      if (errors.length) {
        return sendError(res, 400, 'INVALID_LATEX_MACROS', errors[0].error);
      }
      nextSettings = { ...nextSettings, latexMacros: definitions };
    }
    if (nextSettings) data.settings = nextSettings;
    if (roundTypes !== undefined) data.roundTypes = Array.isArray(roundTypes) ? roundTypes : [];
    if (answerTypes !== undefined) data.answerTypes = Array.isArray(answerTypes) ? answerTypes : [];
    if (tagGroups !== undefined) data.tagGroups = tagGroups || {};
    if (defaultPageAccess !== undefined) data.defaultPageAccess = defaultPageAccess || {};
    if (minimumAcceptedProblems !== undefined) {
      data.minimumAcceptedProblems = Math.max(0, parseInt(minimumAcceptedProblems) || 0);
    }
    if (req.body.problemIdPolicy !== undefined) {
      data.problemIdPolicy = normalizeProblemIdPolicy(req.body.problemIdPolicy);
    }
    if (req.body.problemIdPrefix !== undefined) {
      data.problemIdPrefix = normalizeProblemIdPrefix(req.body.problemIdPrefix);
    }

    const organization = await prisma.organization.update({
      where: { id: currentOrganization.id },
      data,
      include: { themeSettings: true },
    });

    // Regenerate display IDs if problem ID policy or prefix changed
    const idFieldsChanged = req.body.problemIdPolicy !== undefined || req.body.problemIdPrefix !== undefined;
    let regeneration = null;
    if (idFieldsChanged) {
      regeneration = await regenerateProblemDisplayIds(prisma, { organization });
    }

    res.json({
      ...serializeOrganization(organization, { canManage: true }),
      ...(regeneration
        ? {
            regeneratedProblems: regeneration.changed,
            totalProblems: regeneration.total,
          }
        : {}),
    });
  } catch (error) {
    if (sendTournamentCodeError(res, error)) return;
    console.error('PATCH /organizations/:id/settings error:', error);
    sendError(res, 500, 'FAILED_TO_UPDATE_ORGANIZATION_SETTINGS', 'Failed to update organization settings.');
  }
});

router.post('/:id/discord/test', authenticate, requireWorkspacePermission('workspace.integrations'), async (req, res) => {
  try {
    const currentOrganization = await currentOrganizationForParam(req, res);
    if (!currentOrganization) return;
    const webhookUrl = req.body?.webhookUrl || currentOrganization.settings?.discord?.webhookUrl;
    if (!webhookUrl) {
      return sendError(res, 400, 'MISSING_WEBHOOK_URL', 'Please provide a Discord webhook URL.');
    }

    const testPayload = {
      username: 'PROSE',
      embeds: [
        {
          title: 'Discord Webhook Connected',
          description: `PROSE notifications are now connected to this channel for **${currentOrganization.name}**.\n\nYou will receive real-time updates for problem proposals, reviews, testsolves, and reminders. Problem statements and solutions remain confidential and are never broadcast externally.`,
          color: DISCORD_COLORS.BLURPLE,
          fields: [
            { name: 'Workspace', value: currentOrganization.name, inline: true },
            { name: 'Status', value: 'Active & Verified', inline: true },
          ],
          footer: {
            text: 'PROSE • Math Contest Platform',
          },
          timestamp: new Date().toISOString(),
        },
      ],
    };

    const result = await postToDiscordWebhook(webhookUrl, testPayload);
    if (!result.ok) {
      return sendError(res, 400, 'DISCORD_WEBHOOK_FAILED', result.error || 'Failed to send test message to Discord.');
    }

    res.json({ success: true, message: 'Test message sent to Discord!' });
  } catch (error) {
    console.error('POST /organizations/:id/discord/test error:', error);
    sendError(res, 500, 'DISCORD_TEST_ERROR', 'Failed to test Discord webhook.');
  }
});

router.patch('/:id/theme', authenticate, requireWorkspacePermission('workspace.theme'), async (req, res) => {
  try {
    const currentOrganization = await currentOrganizationForParam(req, res);
    if (!currentOrganization) return;
    const lightTheme = {
      ...sanitizeThemePalette(
        { ...(req.body.lightTheme || {}), ...(!req.body.lightTheme ? req.body : {}) },
        DEFAULT_LIGHT_THEME
      ),
      badgePalette: req.body.lightTheme?.badgePalette || req.body.badgePalette || {},
    };
    const darkTheme = {
      ...sanitizeThemePalette(req.body.darkTheme || {}, DEFAULT_DARK_THEME),
      badgePalette: req.body.darkTheme?.badgePalette || {},
    };
    // Empty string must clear the logo (Remove logo → logoUrl: '').
    const nextLogoUrl =
      req.body.logoUrl !== undefined ? (req.body.logoUrl ? String(req.body.logoUrl).trim() : null) : undefined;
    const themeSettingsData = {
      primaryColor: lightTheme.primaryColor,
      accentColor: lightTheme.accentColor,
      sidebarColor: lightTheme.sidebarColor,
      ctaColor: lightTheme.ctaColor,
      ctaTextColor: lightTheme.ctaTextColor,
      badgePalette: lightTheme.badgePalette || req.body.badgePalette || {},
      lightTheme,
      darkTheme,
      logoUrl: nextLogoUrl !== undefined ? nextLogoUrl : currentOrganization.logoUrl || null,
    };

    // Privileged write: route authz already ran — see tournament.js (RLS
    // policy can't see the creator shortcut and rejects with 42501).
    await upsertThemeSettingsPrivileged(currentOrganization.id, themeSettingsData);

    const organization = await prisma.organization.update({
      where: { id: currentOrganization.id },
      data: {
        theme: lightTheme,
        lightTheme,
        darkTheme,
        ...(nextLogoUrl !== undefined ? { logoUrl: nextLogoUrl } : {}),
      },
      include: { themeSettings: true },
    });
    res.json(serializeOrganization(organization, { canManage: true }));
  } catch (error) {
    console.error('PATCH /organizations/:id/theme error:', error);
    sendError(res, 500, 'FAILED_TO_UPDATE_ORGANIZATION_THEME', 'Failed to update organization theme.');
  }
});

router.patch('/:id/problem-id-policy', authenticate, requireWorkspacePermission('workspace.settings'), async (req, res) => {
  try {
    const currentOrganization = await currentOrganizationForParam(req, res);
    if (!currentOrganization) return;
    const problemIdPolicy = normalizeProblemIdPolicy(req.body.problemIdPolicy);
    const problemIdPrefix = normalizeProblemIdPrefix(req.body.problemIdPrefix);

    const organization = await prisma.organization.update({
      where: { id: currentOrganization.id },
      data: { problemIdPolicy, problemIdPrefix },
      include: { themeSettings: true },
    });
    const regeneration = await regenerateProblemDisplayIds(prisma, { organization });
    res.json({
      ...serializeOrganization(organization, { canManage: true }),
      regeneratedProblems: regeneration.changed,
      totalProblems: regeneration.total,
    });
  } catch (error) {
    console.error('PATCH /organizations/:id/problem-id-policy error:', error);
    sendError(res, 500, 'FAILED_TO_UPDATE_ITEM_ID_POLICY', 'Failed to update item ID policy.');
  }
});


export default router;

