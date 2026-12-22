import crypto from 'crypto';
import { ADMIN_EMAILS, ALLOWED_EMAIL_DOMAIN, TOPICS } from '../config/env.js';
import {
  domainIndex,
  encryptedJsonWrite,
  normalizeEmail,
  readEncrypted,
  readEncryptedJson,
  tournamentCodeHash,
} from './security.js';
import { serializeManagementPolicy } from './managementPolicy.js';
import { archiveExpiredDeletion } from './deletionLifecycle.js';
import { readWorkspaceAccess } from './workspaceAccess.js';
import { currentRequestOrganization } from './orgContext.js';
import { privilegedDb } from './db.js';
import {
  readTournamentCodeFromSettings,
  settingsWithTournamentCode,
  TEAM_CODE_CIPHERTEXT_SETTING,
} from './tournamentCodes.js';

export const DEFAULT_ORG_ID = 'lamt-default';

export const DEFAULT_WORKSPACE_TOPICS = [
  'Writing',
  'Design',
  'Engineering',
  'Strategy',
  'Operations',
  'Research',
  'Puzzle',
  'Logic',
  'Computer Science',
];

const defaultTopics = TOPICS?.length ? TOPICS : DEFAULT_WORKSPACE_TOPICS.slice(0, 4);

export const DEFAULT_THEME = {
  primaryColor: '#2774AE',
  accentColor: '#2774AE',
  sidebarColor: '#F7F7F8',
  ctaColor: '#FFD100',
  ctaTextColor: '#003B5C',
};

export const DEFAULT_LIGHT_THEME = {
  ...DEFAULT_THEME,
  backgroundColor: '#F5F8FC',
  surfaceColor: '#FFFFFF',
  surface2Color: '#EEF4FA',
  surfaceOffsetColor: '#E3EEF7',
  dividerColor: '#DDE8F4',
  borderColor: '#C8D8EA',
  textColor: '#0A1628',
  textMutedColor: '#2C4A6E',
  textFaintColor: '#4A6B8A',
  textInverseColor: '#FFFFFF',
  accentHoverColor: '#005587',
  ctaHoverColor: '#FFC72C',
};

export const DEFAULT_DARK_THEME = {
  primaryColor: '#BFD9F0',
  accentColor: '#8BB8E8',
  sidebarColor: '#0A0A0C',
  ctaColor: '#FFD100',
  ctaTextColor: '#0F1D33',
  backgroundColor: '#0F1D33',
  surfaceColor: '#16283F',
  surface2Color: '#1C3048',
  surfaceOffsetColor: '#223751',
  dividerColor: '#2A4361',
  borderColor: '#35527A',
  textColor: '#D9E9F7',
  textMutedColor: '#A9C4DE',
  textFaintColor: '#7B9CC0',
  textInverseColor: '#0F1D33',
  accentHoverColor: '#A8C8EE',
  ctaHoverColor: '#FFC72C',
};

export const THEME_COLOR_FIELDS = Object.keys(DEFAULT_LIGHT_THEME);

export const BUILT_IN_ROUND_TYPES = [
  { label: 'Individual', value: 'Individual', mode: 'individual', answerMode: 'short_answer' },
  { label: 'Team', value: 'Team', mode: 'team', answerMode: 'short_answer' },
  { label: 'Guts', value: 'Guts', mode: 'team', answerMode: 'sequential_sets' },
  { label: 'Power', value: 'Power', mode: 'team', answerMode: 'proof' },
  { label: 'Proof / TCS', value: 'Proof/TCS', mode: 'team', answerMode: 'proof' },
  { label: 'Puzzle', value: 'Puzzle', mode: 'team', answerMode: 'puzzle' },
  { label: 'Relay', value: 'Relay', mode: 'team', answerMode: 'relay_dependent' },
  { label: 'Constellation', value: 'Constellation', mode: 'team', answerMode: 'live_submission' },
  { label: 'Estimation', value: 'Estimation', mode: 'mixed', answerMode: 'estimation' },
  { label: 'Tiebreak', value: 'Tiebreak', mode: 'individual', answerMode: 'tiebreak' },
  { label: 'Code Challenge', value: 'Code Challenge', mode: 'individual', answerMode: 'code' },
  { label: 'Case Study', value: 'Case Study', mode: 'team', answerMode: 'written_response' },
  { label: 'Design Review', value: 'Design Review', mode: 'team', answerMode: 'rubric' },
  { label: 'Presentation', value: 'Presentation', mode: 'team', answerMode: 'rubric' },
  { label: 'Build Sprint', value: 'Build Sprint', mode: 'team', answerMode: 'file_link' },
];

export const BUILT_IN_ANSWER_TYPES = [
  'Numerical Response',
  'Exact Expression',
  'Proof',
  'Multi-part Proof',
  'Estimation',
  'Multiple Choice',
  'Relay-dependent',
  'Puzzle / Rule-sheet',
  'File / Image Attachment',
  'Written Response',
  'Code',
  'Design / Diagram',
  'File / Link Submission',
  'Rubric-scored',
];

export const DEFAULT_PAGE_ACCESS = {
  dashboard: true,
  write: true,
  inventory: true,
  feedback: false,
  exams: false,
  discussions: true,
  archive: false,
  hallOfFame: false,
  leaderboard: true,
  admin: false,
};

export const ROLE_PAGE_KEYS = Object.keys(DEFAULT_PAGE_ACCESS);

export const ROLE_ACTIONS = [
  // Problems
  { key: 'problems.create', group: 'Problems', label: 'Create problems' },
  { key: 'problems.editOwn', group: 'Problems', label: 'Edit own problems' },
  { key: 'content.editAny', group: 'Problems', label: 'Edit any problem' },
  { key: 'problems.deleteOwn', group: 'Problems', label: 'Delete own problems' },
  { key: 'problems.deleteAny', group: 'Problems', label: 'Delete any problem' },
  { key: 'problems.archiveOwn', group: 'Problems', label: 'Archive own problems' },
  { key: 'problems.archiveAny', group: 'Problems', label: 'Archive any problem' },
  { key: 'problems.restoreAny', group: 'Problems', label: 'Restore archived problems' },
  { key: 'problems.viewSolutionsAny', group: 'Problems', label: 'See answers and solutions on any problem' },
  { key: 'content.manage', group: 'Problems', label: 'Manage all content operations' },
  { key: 'content.publish', group: 'Problems', label: 'Publish final problem material' },
  // Review
  { key: 'review.submit', group: 'Review', label: 'Submit reviews' },
  { key: 'review.editOwn', group: 'Review', label: 'Edit own feedback' },
  { key: 'review.deleteOwn', group: 'Review', label: 'Delete own feedback' },
  { key: 'review.deleteAny', group: 'Review', label: "Delete anyone's feedback" },
  { key: 'review.resolveAny', group: 'Review', label: 'Resolve feedback on any problem' },
  { key: 'review.assign', group: 'Review', label: 'Assign problems for review' },
  { key: 'review.seeReviewerNames', group: 'Review', label: 'See reviewer names on blind problems' },
  // Exams
  { key: 'exams.create', group: 'Exams', label: 'Create exams' },
  { key: 'exams.editOwn', group: 'Exams', label: 'Edit own exams' },
  { key: 'exams.editAny', group: 'Exams', label: 'Edit any exam' },
  { key: 'exams.deleteOwn', group: 'Exams', label: 'Delete own exams' },
  { key: 'exams.deleteAny', group: 'Exams', label: 'Delete any exam' },
  { key: 'exams.publish', group: 'Exams', label: 'Publish and unpublish exams' },
  { key: 'exams.assignProblems', group: 'Exams', label: 'Add and reorder problems in exams' },
  { key: 'exams.inviteTestsolvers', group: 'Exams', label: 'Invite testsolvers' },
  { key: 'exams.viewResults', group: 'Exams', label: 'View testsolve results' },
  { key: 'exams.lock', group: 'Exams', label: 'Lock and unlock exams' },
  { key: 'exams.manageAccess', group: 'Exams', label: 'Change exam access lists' },
  // Inventory
  { key: 'inventory.view', group: 'Inventory', label: 'Open the problem inventory' },
  { key: 'inventory.export', group: 'Inventory', label: 'Export inventory data' },
  { key: 'inventory.import', group: 'Inventory', label: 'Import problems' },
  { key: 'inventory.bulkEdit', group: 'Inventory', label: 'Bulk edit inventory rows' },
  { key: 'inventory.delete', group: 'Inventory', label: 'Delete inventory rows' },
  // Members
  { key: 'members.view', group: 'Members', label: 'View members' },
  { key: 'members.viewProfiles', group: 'Members', label: 'View member profiles' },
  { key: 'members.invite', group: 'Members', label: 'Invite members' },
  { key: 'members.approve', group: 'Members', label: 'Approve contributors' },
  { key: 'members.remove', group: 'Members', label: 'Remove members' },
  { key: 'members.changeRole', group: 'Members', label: 'Change member roles' },
  { key: 'members.disable', group: 'Members', label: 'Disable contributors' },
  { key: 'members.assignBelow', group: 'Members', label: 'Manage lower-role access' },
  { key: 'members.passwordReset', group: 'Members', label: 'Generate password reset links' },
  // Roles
  { key: 'roles.manage', group: 'Roles', label: 'Manage roles and permissions' },
  { key: 'roles.create', group: 'Roles', label: 'Create and duplicate roles' },
  { key: 'roles.delete', group: 'Roles', label: 'Delete custom roles' },
  // Workspace
  { key: 'workspace.settings', group: 'Workspace', label: 'Manage team settings' },
  { key: 'workspace.theme', group: 'Workspace', label: 'Manage theme and logo' },
  { key: 'workspace.formats', group: 'Workspace', label: 'Manage formats, tags, and answer types' },
  { key: 'workspace.teamCode', group: 'Workspace', label: 'Rotate team code' },
  { key: 'workspace.managementPolicy', group: 'Workspace', label: 'Manage statuses and point rules' },
  { key: 'workspace.integrations', group: 'Workspace', label: 'Manage integrations and webhooks' },
  { key: 'workspace.billing', group: 'Workspace', label: 'Manage plan and billing' },
  { key: 'workspace.support', group: 'Workspace', label: 'Manage support tickets' },
  { key: 'workspace.diagnostics', group: 'Workspace', label: 'View diagnostics' },
  { key: 'workspace.audit', group: 'Workspace', label: 'View the audit log' },
  { key: 'workspace.deletion', group: 'Workspace', label: 'Approve or cancel deletion' },
  { key: 'workspace.managers', group: 'Workspace', label: 'Assign P.R.O.S.E Managers' },
  // Discussions
  { key: 'discussions.post', group: 'Discussions', label: 'Post in discussions' },
  { key: 'discussions.moderate', group: 'Discussions', label: 'Moderate discussions' },
  { key: 'discussions.manageBoards', group: 'Discussions', label: 'Manage discussion boards' },
  // Points
  { key: 'leaderboard.manage', group: 'Points', label: 'Manage contributor points' },
  // Data
  { key: 'data.export', group: 'Data', label: 'Export workspace data' },
  { key: 'data.audit', group: 'Data', label: 'View permission and role history' },
];

export const ROLE_ACTION_KEYS = ROLE_ACTIONS.map((action) => action.key);

export const PROTECTED_MANAGER_PERMISSIONS = [
  'members.passwordReset',
  'roles.manage',
  'workspace.settings',
  'workspace.theme',
  'workspace.formats',
  'workspace.teamCode',
  'workspace.managementPolicy',
  'workspace.billing',
  'workspace.support',
  'workspace.diagnostics',
  'workspace.deletion',
  'workspace.managers',
];

// Settings a non-manager member may receive in their organization payload.
// Everything else is omitted so billing IDs, integration secrets, ownership
// markers and role policies never leave the server to ordinary members.
export const MEMBER_SAFE_SETTINGS_KEYS = [
  'latexMacros',
  'discussions',
  'memberOnboarding',
  'requireEndorsements',
  'unresolvedBlocksReady',
  'sharpCorners',
  'scoutQueuedWorkEnabled',
];

// Settings the workspace settings endpoint may write. Any key outside this
// list is ignored; the privileged keys below are rejected outright.
export const ALLOWED_WORKSPACE_SETTINGS_KEYS = [
  ...MEMBER_SAFE_SETTINGS_KEYS,
  'discord',
];

export const PROTECTED_SETTINGS_KEYS = [
  'billing',
  'accessControl',
  'platformPricing',
  'creatorUserId',
  'creatorEmailHash',
  'creationSource',
  'setupStatus',
  'rolePolicy',
  'rolePolicyHistory',
  'managementPolicy',
  'managementPolicyHistory',
  'teamCodeCiphertext',
  'joinLinkVersion',
  'customWebhooks',
];

const pageAccess = (overrides = {}) =>
  ROLE_PAGE_KEYS.reduce(
    (next, key) => ({
      ...next,
      [key]: overrides[key] !== undefined ? !!overrides[key] : !!DEFAULT_PAGE_ACCESS[key],
    }),
    {}
  );

const actions = (enabled = []) =>
  ROLE_ACTION_KEYS.reduce(
    (next, key) => ({
      ...next,
      [key]: enabled.includes(key),
    }),
    {}
  );

const normalizeExamIdList = (value) =>
  Array.from(
    new Set(
      (Array.isArray(value) ? value : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )
  ).slice(0, 500);

const normalizeExamAccess = (input = {}, fallback = {}) => {
  const source = input && typeof input === 'object' ? input : {};
  const base = fallback && typeof fallback === 'object' ? fallback : {};
  const mode =
    source.mode === 'selected' || source.mode === 'all'
      ? source.mode
      : base.mode === 'selected'
        ? 'selected'
        : 'all';
  return {
    mode,
    examIds:
      source.examIds !== undefined
        ? normalizeExamIdList(source.examIds)
        : normalizeExamIdList(base.examIds),
  };
};

const contributorPages = pageAccess({
  dashboard: true,
  write: true,
  inventory: true,
  leaderboard: true,
});

// Newcomer tier: dashboard + write only. No inventory, review, exams, or
// archive — members land here on approval when the workspace enables tier
// rules, and auto-convert to Contributor on clearing the configured bars.
const newbiePages = pageAccess({
  dashboard: true,
  write: true,
  inventory: false,
  leaderboard: false,
  discussions: false,
});

const adminPages = pageAccess({
  dashboard: true,
  write: true,
  inventory: true,
  feedback: true,
  exams: true,
  discussions: true,
  archive: true,
  hallOfFame: true,
  leaderboard: true,
  admin: true,
});

export const DEFAULT_ROLE_POLICY = {
  version: 1,
  roles: [
    {
      id: 'newbie',
      label: 'Newbie',
      description: 'Newcomer. Writes problems only until clearing the workspace qualification bars.',
      badgeColor: '#8A8F98',
      rank: 5,
      system: true,
      permissions: {
        pages: newbiePages,
        actions: actions(['problems.create']),
      },
    },
    {
      id: 'contributor',
      label: 'Contributor',
      description: 'Writes and manages their own work. Other surfaces are enabled by team policy.',
      badgeColor: '#6B8BAD',
      rank: 10,
      system: true,
      permissions: {
        pages: contributorPages,
        actions: actions([
          'problems.create',
          'problems.editOwn',
          'problems.deleteOwn',
          'problems.archiveOwn',
          'review.submit',
          'review.editOwn',
          'review.deleteOwn',
          'inventory.view',
          'inventory.export',
          'discussions.post',
        ]),
      },
    },
    {
      id: 'admin',
      label: 'Admin',
      description: 'Runs content operations and approves contributors, under P.R.O.S.E Manager governance.',
      badgeColor: '#2774AE',
      rank: 60,
      system: true,
      permissions: {
        pages: adminPages,
        actions: actions([
          'problems.create',
          'problems.editOwn',
          'content.editAny',
          'problems.deleteOwn',
          'problems.deleteAny',
          'problems.archiveOwn',
          'problems.archiveAny',
          'problems.restoreAny',
          'problems.viewSolutionsAny',
          'content.manage',
          'content.publish',
          'review.submit',
          'review.editOwn',
          'review.deleteOwn',
          'review.deleteAny',
          'review.resolveAny',
          'review.assign',
          'review.seeReviewerNames',
          'exams.create',
          'exams.editOwn',
          'exams.editAny',
          'exams.deleteOwn',
          'exams.deleteAny',
          'exams.publish',
          'exams.assignProblems',
          'exams.inviteTestsolvers',
          'exams.viewResults',
          'exams.lock',
          'exams.manageAccess',
          'inventory.view',
          'inventory.export',
          'inventory.import',
          'inventory.bulkEdit',
          'inventory.delete',
          'members.view',
          'members.viewProfiles',
          'members.invite',
          'members.approve',
          'members.remove',
          'members.changeRole',
          'members.disable',
          'members.assignBelow',
          'roles.create',
          'roles.delete',
          'workspace.integrations',
          'workspace.audit',
          'discussions.post',
          'discussions.moderate',
          'discussions.manageBoards',
          'leaderboard.manage',
          'data.export',
          'data.audit',
        ]),
      },
    },
    {
      id: 'prose_manager',
      label: 'P.R.O.S.E Manager',
      description: 'Workspace guru with content operations plus protected governance powers.',
      // Dark gold, not the brand #FFD100: badge colors render as text/chips on
      // white surfaces and must clear WCAG AA 4.5:1 (#8C6D00 = 4.83:1).
      badgeColor: '#8C6D00',
      rank: 100,
      system: true,
      protected: true,
      permissions: {
        pages: adminPages,
        actions: actions(ROLE_ACTION_KEYS),
      },
    },
  ],
};

const normalizeRoleId = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_ -]/g, '')
    .replace(/[\s-]+/g, '_')
    .replace(/^_+|_+$/g, '');

const normalizePermissionMap = (input = {}, allowedKeys = [], fallback = {}) => {
  const source = input && typeof input === 'object' ? input : {};
  return allowedKeys.reduce(
    (next, key) => ({
      ...next,
      [key]: source[key] !== undefined ? !!source[key] : !!fallback[key],
    }),
    {}
  );
};

const byId = (roles = []) =>
  roles.reduce((next, role) => {
    next[role.id] = role;
    return next;
  }, {});

const defaultRoleMap = byId(DEFAULT_ROLE_POLICY.roles);

const normalizeRoleDefinition = (role, fallback = null) => {
  const source = role && typeof role === 'object' ? role : {};
  const id = normalizeRoleId(source.id || fallback?.id);
  if (!id) return null;
  if (id === 'owner' || id === 'pending' || id === 'demo') return null;

  const base = fallback || {
    id,
    label: id
      .split('_')
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' '),
    description: '',
    badgeColor: '#6B8BAD',
    rank: 30,
    system: false,
    protected: false,
    permissions: {
      pages: contributorPages,
      actions: actions([]),
    },
  };
  const isManager = id === 'prose_manager';
  const isSystem = !!base.system || ['newbie', 'contributor', 'admin', 'prose_manager'].includes(id);
  const rank = isManager
    ? 100
    : Math.max(1, Math.min(99, parseInt(source.rank ?? base.rank, 10) || base.rank || 30));
  const pages = normalizePermissionMap(
    source.permissions?.pages,
    ROLE_PAGE_KEYS,
    base.permissions?.pages || DEFAULT_PAGE_ACCESS
  );
  const rawActions = normalizePermissionMap(
    source.permissions?.actions,
    ROLE_ACTION_KEYS,
    base.permissions?.actions || {}
  );
  const roleActions = ROLE_ACTION_KEYS.reduce(
    (next, key) => ({
      ...next,
      // Protected permissions are special manager powers, but a workspace
      // can grant one to another role explicitly (the settings UI confirms
      // before doing so). Defaults for non-manager roles remain false.
      [key]: isManager ? true : !!rawActions[key],
    }),
    {}
  );
  const examAccess = isManager
    ? { mode: 'all', examIds: [] }
    : normalizeExamAccess(source.permissions?.examAccess, base.permissions?.examAccess);

  return {
    id,
    label:
      String(source.label || base.label || id)
        .trim()
        .slice(0, 80) ||
      base.label ||
      id,
    description: String(source.description ?? base.description ?? '')
      .trim()
      .slice(0, 280),
    badgeColor: sanitizeHexColor(source.badgeColor, base.badgeColor || '#6B8BAD'),
    rank,
    system: isSystem,
    protected: isManager,
    permissions: {
      pages: isManager ? adminPages : pages,
      actions: roleActions,
      examAccess,
    },
  };
};

export const normalizeRolePolicy = (input = {}) => {
  const source = input && typeof input === 'object' ? input : {};
  const incoming = Array.isArray(source.roles) ? source.roles : [];
  const incomingMap = byId(
    incoming.map((role) => ({ ...role, id: normalizeRoleId(role.id) })).filter((role) => role.id)
  );
  const roles = [];

  DEFAULT_ROLE_POLICY.roles.forEach((defaultRole) => {
    roles.push(normalizeRoleDefinition(incomingMap[defaultRole.id], defaultRole));
  });

  incoming.forEach((role) => {
    const id = normalizeRoleId(role.id);
    if (!id || defaultRoleMap[id] || roles.some((existing) => existing.id === id)) return;
    const normalized = normalizeRoleDefinition({ ...role, id });
    if (normalized) roles.push(normalized);
  });

  return {
    version: 1,
    updatedAt: source.updatedAt || null,
    updatedBy: source.updatedBy || null,
    roles: roles.filter(Boolean).sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label)),
  };
};

export const snapshotRolePolicy = (policy) => {
  const normalized = normalizeRolePolicy(policy);
  return {
    version: normalized.version,
    updatedAt: normalized.updatedAt,
    updatedBy: normalized.updatedBy,
    roles: normalized.roles.map((role) => ({
      id: role.id,
      label: role.label,
      description: role.description,
      badgeColor: role.badgeColor,
      rank: role.rank,
      system: role.system,
      protected: role.protected,
      permissions: {
        pages: { ...role.permissions.pages },
        actions: { ...role.permissions.actions },
        examAccess: {
          mode: role.permissions.examAccess?.mode === 'selected' ? 'selected' : 'all',
          examIds: [...(role.permissions.examAccess?.examIds || [])],
        },
      },
    })),
  };
};

export const normalizeRolePolicyHistory = (history = []) =>
  (Array.isArray(history) ? history : [])
    .map((entry) => ({
      id: String(entry.id || '').trim(),
      savedAt: entry.savedAt || null,
      savedBy: entry.savedBy || null,
      rolePolicy: snapshotRolePolicy(entry.rolePolicy || entry.policy || DEFAULT_ROLE_POLICY),
    }))
    .filter((entry) => entry.id);

export const getOrganizationRolePolicy = (organization = null) =>
  normalizeRolePolicy(organization?.settings?.rolePolicy || DEFAULT_ROLE_POLICY);

export const getRoleDefinition = (roleId, organization = null) => {
  const normalizedId = normalizeRoleId(roleId === 'member' ? 'contributor' : roleId);
  const policy = getOrganizationRolePolicy(organization);
  return (
    policy.roles.find((role) => role.id === normalizedId) ||
    policy.roles.find((role) => role.id === 'contributor') ||
    DEFAULT_ROLE_POLICY.roles[0]
  );
};

export const getRoleOptions = (organization = null) => getOrganizationRolePolicy(organization).roles;

export const organizationInclude = {
  themeSettings: true,
};

const LEGACY_ACCESS_CUTOFF = new Date(process.env.PROSE_LEGACY_ACCESS_CUTOFF || '2026-05-31T07:45:00.000Z');
let defaultOrganizationBackfillPromise = null;

const accessForLegacyUser = (user, role) => ({
  ...DEFAULT_PAGE_ACCESS,
  ...(user.pageAccess && typeof user.pageAccess === 'object' ? user.pageAccess : {}),
  feedback: true,
  archive: true,
  hallOfFame: true,
  exams: role === 'admin' || role === 'prose_manager' || Boolean(user.pageAccess?.exams),
  admin: role === 'admin' || role === 'prose_manager',
});

const roleForLegacyUser = (user) => {
  const email = normalizeEmail(readEncrypted(user, 'email', 'emailCiphertext', user.email || ''));
  return user.isAdmin || ADMIN_EMAILS.map(normalizeEmail).includes(email) ? 'admin' : 'contributor';
};

const runDefaultOrganizationBackfill = async (prisma, organizationId) => {
  const legacyUsers = await prisma.user.findMany({
    where: { createdAt: { lte: LEGACY_ACCESS_CUTOFF } },
    select: {
      id: true,
      email: true,
      emailCiphertext: true,
      isAdmin: true,
      pageAccess: true,
      activeOrganizationId: true,
    },
  });

  await Promise.all(
    legacyUsers.map(async (user) => {
      const existingMembership = await prisma.organizationMembership.findUnique({
        where: { userId_organizationId: { userId: user.id, organizationId } },
        select: { id: true },
      });
      if (existingMembership) {
        if (!user.activeOrganizationId) {
          await prisma.user.update({
            where: { id: user.id },
            data: { activeOrganizationId: organizationId },
          });
        }
        return;
      }
      const role = roleForLegacyUser(user);
      await prisma.organizationMembership.create({
        data: {
          userId: user.id,
          organizationId,
          role,
          status: 'approved',
          pageAccess: accessForLegacyUser(user, role),
          approvedAt: new Date(),
        },
      });
      if (!user.activeOrganizationId) {
        await prisma.user.update({
          where: { id: user.id },
          data: { activeOrganizationId: organizationId },
        });
      }
    })
  );

  await Promise.all([
    // prisma.tournament.updateMany({
    //   where: { organizationId: null },
    //   data: { organizationId },
    // }),
    prisma.exam.updateMany({
      where: { organizationId: null },
      data: { organizationId },
    }),
    prisma.officialPlacement.updateMany({
      where: { organizationId: null },
      data: { organizationId },
    }),
  ]);

  const legacyProblems = await prisma.problem.findMany({
    where: {
      OR: [{ organizationId: null }, { displayId: null }],
    },
    select: { id: true, organizationId: true, displayId: true },
  });

  await Promise.all(
    legacyProblems.map((problem) =>
      prisma.problem
        .update({
          where: { id: problem.id },
          data: {
            organizationId: problem.organizationId || organizationId,
            displayId: problem.displayId || problem.id,
          },
        })
        .catch((error) => {
          // A duplicate (organizationId, displayId) is a pre-existing data
          // conflict, not a migration blocker — skip the row so a single bad
          // legacy record can't crash every subsequent problem write.
          if (error?.code === 'P2002') return null;
          throw error;
        })
    )
  );
};

// RLS-safe ThemeSettings write. During org creation (and creator-first-save)
// the row must be written BEFORE/while the caller's manager membership is
// visible to the SQL policy — under an RLS transaction app_org_write() is
// still false and Postgres rejects the insert (42501). These call sites have
// already passed route-level authz, so the privileged client is correct here.
export const upsertThemeSettingsPrivileged = (organizationId, data) =>
  privilegedDb.themeSettings.upsert({
    where: { organizationId },
    update: data,
    create: { organizationId, ...data },
  });

export const normalizeTheme = (theme = {}, themeSettings = null) => ({
  ...DEFAULT_LIGHT_THEME,
  ...(theme || {}),
  ...(themeSettings?.lightTheme || {}),
  ...(themeSettings
    ? {
        primaryColor: themeSettings.primaryColor,
        accentColor: themeSettings.accentColor,
        sidebarColor: themeSettings.sidebarColor,
        ctaColor: themeSettings.ctaColor,
        ctaTextColor: themeSettings.ctaTextColor,
        badgePalette: themeSettings.badgePalette || {},
      }
    : {}),
});

export const serializeOrganization = (organization, options = {}) => {
  if (!organization) return null;
  const rawSettings = organization.settings || {};
  const access = readWorkspaceAccess(rawSettings);
  const canManage = options.canManage === true;
  const settings = {};
  MEMBER_SAFE_SETTINGS_KEYS.forEach((key) => {
    if (rawSettings[key] !== undefined) settings[key] = rawSettings[key];
  });
  if (canManage && rawSettings.discord && typeof rawSettings.discord === 'object') {
    settings.discord = {
      enabled: Boolean(rawSettings.discord.enabled),
      webhookUrl:
        typeof rawSettings.discord.webhookUrl === 'string' ? rawSettings.discord.webhookUrl : '',
      events: rawSettings.discord.events || {},
    };
  }
  // The team code ciphertext, billing, owner bans, ownership markers and
  // integration secrets never belong in a payload, even for managers.
  delete settings[TEAM_CODE_CIPHERTEXT_SETTING];
  const allowedEmailDomains = readEncryptedJson(
    organization.allowedEmailDomainsCiphertext,
    organization.allowedEmailDomains || []
  );
  const customEmails = canManage
    ? readEncryptedJson(organization.customEmailsCiphertext, [])
    : [];
  const requireEndorsements = rawSettings.requireEndorsements !== false;
  const unresolvedBlocksReady = rawSettings.unresolvedBlocksReady !== false;
  return {
    id: organization.id,
    slug: organization.slug,
    name: organization.name,
    shortName: organization.shortName,
    logoUrl: organization.logoUrl,
    allowedEmailDomains,
    customEmails,
    tournamentCodeConfigured: Boolean(organization.tournamentCodeHash || organization.inviteCode),
    topics: organization.topics || defaultTopics,
    roundTypes:
      Array.isArray(organization.roundTypes) && organization.roundTypes.length
        ? organization.roundTypes
        : BUILT_IN_ROUND_TYPES,
    answerTypes:
      Array.isArray(organization.answerTypes) && organization.answerTypes.length
        ? organization.answerTypes
        : BUILT_IN_ANSWER_TYPES,
    tagGroups: organization.tagGroups || {},
    problemIdPolicy: organization.problemIdPolicy || 'initials_sequence',
    problemIdPrefix: organization.problemIdPrefix || 'I',
    theme: normalizeTheme(organization.theme, organization.themeSettings),
    lightTheme: {
      ...DEFAULT_LIGHT_THEME,
      ...normalizeTheme(organization.theme, organization.themeSettings),
      ...(organization.lightTheme || {}),
      ...(organization.themeSettings?.lightTheme || {}),
    },
    darkTheme: {
      ...DEFAULT_DARK_THEME,
      ...(organization.darkTheme || {}),
      ...(organization.themeSettings?.darkTheme || {}),
    },
    defaultPageAccess: organization.defaultPageAccess || DEFAULT_PAGE_ACCESS,
    minimumAcceptedProblems: organization.minimumAcceptedProblems || 0,
    requireEndorsements,
    unresolvedBlocksReady,
    deletionStatus: organization.deletionStatus || 'active',
    deletionReversibleUntil: organization.deletionReversibleUntil,
    access: { status: access.status, message: access.message },
    settings,
    rolePolicy: snapshotRolePolicy(getOrganizationRolePolicy(organization)),
    managementPolicy: serializeManagementPolicy(rawSettings),
    createdAt: organization.createdAt,
    updatedAt: organization.updatedAt,
  };
};

// Mirrors the badge palette in the client. A newly invented tag gets one of
// these at creation time, and an admin can change it later in Settings → Tags.
// The name hash matches the client fallback, so the chip keeps the same colour
// even before the refreshed config reaches the open tab.
const NEW_TAG_COLORS = ['algebra', 'geometry', 'number-theory', 'combinatorics', 'proof', 'puzzle'];
const newTagColor = (tag) => {
  let hash = 2166136261;
  const name = String(tag || '');
  for (let index = 0; index < name.length; index += 1) {
    hash ^= name.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return NEW_TAG_COLORS[(hash >>> 0) % NEW_TAG_COLORS.length];
};

/**
 * When authors invent tags on write/edit, fold them into the org catalog so
 * filters and future MultiSelects see them (topics + tagGroups.subject).
 * Case-insensitive de-dupe; preserves existing casing.
 */
export const ensureOrganizationTopics = async (prisma, organization, topics) => {
  if (!organization?.id) return organization;
  const incoming = (Array.isArray(topics) ? topics : [])
    .map((t) => String(t || '').trim())
    .filter(Boolean);
  if (!incoming.length) return organization;

  const existing = Array.isArray(organization.topics) ? [...organization.topics] : [];
  const existingLower = new Set(existing.map((t) => String(t).toLowerCase()));
  const toAdd = [];
  for (const tag of incoming) {
    const key = tag.toLowerCase();
    if (existingLower.has(key)) continue;
    existingLower.add(key);
    toAdd.push(tag);
  }
  if (!toAdd.length) return organization;

  const nextTopics = [...existing, ...toAdd];
  const tagGroups =
    organization.tagGroups && typeof organization.tagGroups === 'object'
      ? { ...organization.tagGroups }
      : {};
  const subject = Array.isArray(tagGroups.subject) ? [...tagGroups.subject] : [...existing];
  const subjectLower = new Set(subject.map((t) => String(t).toLowerCase()));
  for (const tag of toAdd) {
    const key = tag.toLowerCase();
    if (subjectLower.has(key)) continue;
    subjectLower.add(key);
    subject.push(tag);
  }
  tagGroups.subject = subject;
  const tagColors =
    tagGroups.tagColors && typeof tagGroups.tagColors === 'object' && !Array.isArray(tagGroups.tagColors)
      ? { ...tagGroups.tagColors }
      : {};
  toAdd.forEach((tag) => {
    if (!tagColors[tag]) tagColors[tag] = newTagColor(tag);
  });
  tagGroups.tagColors = tagColors;

  const db = privilegedDb || prisma;
  try {
    const updated = await db.organization.update({
      where: { id: organization.id },
      data: { topics: nextTopics, tagGroups },
    });
    return updated;
  } catch (error) {
    console.warn(
      `[organization] ensureOrganizationTopics non-fatal update failure for ${organization.id}: ${error?.message || error}`
    );
    return organization;
  }
};

export const ensureDefaultOrganization = async (prisma = privilegedDb) => {
  const db = prisma || privilegedDb;
  const allowedEmailDomains = ALLOWED_EMAIL_DOMAIN ? [ALLOWED_EMAIL_DOMAIN] : ['ucla.edu'];
  const allowedDomainHashes = allowedEmailDomains.map(domainIndex);
  const encryptedDomains = encryptedJsonWrite(allowedEmailDomains);
  const existingOrg = await db.organization.findUnique({
    where: { slug: 'lamt' },
    select: { id: true, tournamentCodeHash: true, settings: true },
  });

  // SECURITY: no hardcoded team code anywhere. INVITE_CODE is a one-time seed
  // for a database that has no code stored yet; if it is unset the server
  // generates a random seed. Nothing is embedded in source — the code lives in
  // the database (keyed hash + encrypted display copy), never in source.
  //
  // The seed is applied ONLY when the organization has no hash yet. Re-applying
  // it on every boot made the env var the de-facto source of truth: it silently
  // reverted codes rotated in the admin panel and left the stored display copy
  // disagreeing with the verifier, so the panel showed a code that never worked.
  // The database wins after the first boot.
  const hasStoredCode = Boolean(existingOrg?.tournamentCodeHash);
  const seedCode = process.env.INVITE_CODE || crypto.randomBytes(9).toString('base64url');
  if (!hasStoredCode && !process.env.INVITE_CODE) {
    console.warn(
      '[SECURITY] INVITE_CODE is not set — seeded the default workspace team code with a random ' +
        'value. Read or rotate it in Settings → Team code. Set INVITE_CODE only to choose the seed ' +
        'for a brand-new database.'
    );
  }
  let organization = await db.organization.upsert({
    where: { slug: 'lamt' },
    update: {
      allowedEmailDomainHashes: allowedDomainHashes,
      allowedEmailDomainsCiphertext: encryptedDomains.ciphertext,
      ...(hasStoredCode
        ? {}
        : {
            tournamentCodeHash: tournamentCodeHash(seedCode),
            settings: settingsWithTournamentCode(existingOrg?.settings || {}, seedCode),
          }),
    },
    create: {
      id: DEFAULT_ORG_ID,
      slug: 'lamt',
      name: 'Los Angeles Math Tournament',
      shortName: 'LAMT',
      allowedEmailDomains: encryptedDomains.ciphertext ? [] : allowedEmailDomains,
      allowedEmailDomainHashes: allowedDomainHashes,
      allowedEmailDomainsCiphertext: encryptedDomains.ciphertext,
      tournamentCodeHash: tournamentCodeHash(seedCode),
      topics: defaultTopics,
      roundTypes: BUILT_IN_ROUND_TYPES,
      answerTypes: BUILT_IN_ANSWER_TYPES,
      tagGroups: {
        subject: defaultTopics,
        round: BUILT_IN_ROUND_TYPES.map((round) => round.value),
      },
      problemIdPolicy: 'initials_sequence',
      problemIdPrefix: 'AU',
      theme: DEFAULT_LIGHT_THEME,
      lightTheme: DEFAULT_LIGHT_THEME,
      darkTheme: DEFAULT_DARK_THEME,
      defaultPageAccess: DEFAULT_PAGE_ACCESS,
      minimumAcceptedProblems: 0,
      settings: settingsWithTournamentCode(
        {
          sharpCorners: true,
          rolePolicy: snapshotRolePolicy(DEFAULT_ROLE_POLICY),
        },
        seedCode
      ),
      themeSettings: {
        create: {
          primaryColor: DEFAULT_LIGHT_THEME.primaryColor,
          accentColor: DEFAULT_LIGHT_THEME.accentColor,
          sidebarColor: DEFAULT_LIGHT_THEME.sidebarColor,
          ctaColor: DEFAULT_LIGHT_THEME.ctaColor,
          ctaTextColor: DEFAULT_LIGHT_THEME.ctaTextColor,
          lightTheme: DEFAULT_LIGHT_THEME,
          darkTheme: DEFAULT_DARK_THEME,
        },
      },
    },
    include: organizationInclude,
  });

  if (!readTournamentCodeFromSettings(organization)) {
    const defaultCode = seedCode;
    try {
      if (organization.tournamentCodeHash === tournamentCodeHash(defaultCode)) {
        organization = await db.organization.update({
          where: { id: organization.id },
          data: { settings: settingsWithTournamentCode(organization.settings || {}, defaultCode) },
          include: organizationInclude,
        });
      }
    } catch {
      // The code hash remains authoritative if the display copy cannot be backfilled.
    }
  }

  if (!organization.themeSettings) {
    await upsertThemeSettingsPrivileged(organization.id, {
      primaryColor: DEFAULT_LIGHT_THEME.primaryColor,
      accentColor: DEFAULT_LIGHT_THEME.accentColor,
      sidebarColor: DEFAULT_LIGHT_THEME.sidebarColor,
      ctaColor: DEFAULT_LIGHT_THEME.ctaColor,
      ctaTextColor: DEFAULT_LIGHT_THEME.ctaTextColor,
      lightTheme: DEFAULT_LIGHT_THEME,
      darkTheme: DEFAULT_DARK_THEME,
    });
    const refreshed = await db.organization.findUnique({
      where: { id: organization.id },
      include: organizationInclude,
    });
    if (!defaultOrganizationBackfillPromise) {
      defaultOrganizationBackfillPromise = runDefaultOrganizationBackfill(db, organization.id).catch(
        (error) => {
          defaultOrganizationBackfillPromise = null;
          throw error;
        }
      );
    }
    await defaultOrganizationBackfillPromise;
    return refreshed;
  }

  if (!defaultOrganizationBackfillPromise) {
    defaultOrganizationBackfillPromise = runDefaultOrganizationBackfill(db, organization.id).catch(
      (error) => {
        defaultOrganizationBackfillPromise = null;
        throw error;
      }
    );
  }
  await defaultOrganizationBackfillPromise;

  return organization;
};

// SECURITY (post-breach hardening): when a USER id is supplied, the default-org
// fallback is deliberately GONE. The old behavior — silently handing the
// default workspace to any authenticated user with no active organization —
// is exactly how all PW content was exfiltrated: any valid session that hit a
// route resolving its org through this helper without an approved membership
// got the default workspace (all problems, reviews, solutions) scoped to it.
// An authenticated user without an approved active membership now gets null,
// and every caller already treats null as "no access" (403/404).
// The fallback ONLY survives for the truly anonymous case (userId === null) —
// public config surfaces that legitimately need default workspace metadata.
export const getCurrentOrganization = async (prisma, userId = null) => {
  if (userId) {
    // The middleware already resolved this organization for the request (and
    // only published it for an approved membership), so re-deriving it here
    // costs two queries that duplicate what it just read. See lib/orgContext.js.
    const alreadyResolved = currentRequestOrganization(userId);
    if (alreadyResolved) return alreadyResolved;
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { activeOrganizationId: true, organizationMemberships: { select: { organizationId: true, status: true } } },
    });
    const activeOrganizationId = user?.activeOrganizationId;
    if (activeOrganizationId) {
      const active = await prisma.organization.findUnique({
        where: { id: activeOrganizationId },
        include: organizationInclude,
      });
      if (active) {
        const approved = user.organizationMemberships?.some(
          (entry) => entry.organizationId === activeOrganizationId && entry.status === 'approved'
        );
        if (!approved) return null; // membership revoked/pending → no access
        return archiveExpiredDeletion(prisma, active, organizationInclude);
      }
    }
    return null; // no default-org fallback for authenticated users
  }
  return archiveExpiredDeletion(prisma, await ensureDefaultOrganization(prisma), organizationInclude);
};

export const getCurrentMembership = async (prisma, userId) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      activeOrganizationId: true,
      organizationMemberships: {
        include: { organization: { include: organizationInclude } },
      },
    },
  });
  const membership = user?.organizationMemberships?.find(
    (entry) => entry.organizationId === user.activeOrganizationId
  );
  return membership || null;
};

export const roleRank = (role, organization = null) => {
  if (role === 'owner') return 1000;
  if (role === 'pending' || role === 'demo') return 0;
  return getRoleDefinition(role, organization)?.rank || 0;
};

export const isApprovedMembership = (membership) => membership?.status === 'approved';

// P.R.O.S.E Managers, owners, and the workspace creator/owner hold protected
// governance powers by default. Admins keep the older manager-equivalent
// workspace operations, but protected permissions come from their role policy.
export const isWorkspaceGovernanceManager = (membership, organization = null) => {
  if (!membership) return false;
  if (membership?.status && membership.status !== 'approved') return false;
  const role = membership?.role;
  if (role === 'prose_manager' || role === 'owner') return true;
  const activeOrg = organization || membership?.organization;
  const userId = membership.userId || membership.id || membership.user?.id;
  if (userId) {
    if (activeOrg?.ownerId && activeOrg.ownerId === userId) return true;
    if (activeOrg?.settings?.creatorUserId && activeOrg.settings.creatorUserId === userId) return true;
  }
  return false;
};

export const isProseManagerMembership = (membership, organization = null) => {
  if (!membership) return false;
  if (membership?.status && membership.status !== 'approved') return false;
  if (isWorkspaceGovernanceManager(membership, organization)) return true;
  // Admin retains legacy manager-equivalent operations (content, account
  // erasure, workspace management). Protected permissions are checked above
  // through isWorkspaceGovernanceManager so an admin only gets them from its
  // explicit role policy after the Roles-page confirmation.
  return membership?.role === 'admin';
};


export const resolveEffectivePermissions = (membership, organization = null) => {
  const activeOrganization = organization || membership?.organization || null;
  const isProseManager = isWorkspaceGovernanceManager(membership, activeOrganization);
  const roleDefinition = getRoleDefinition(membership?.role || 'contributor', activeOrganization);
  const basePages = {
    ...DEFAULT_PAGE_ACCESS,
    ...(activeOrganization?.defaultPageAccess || {}),
    ...(roleDefinition.permissions?.pages || {}),
    ...(isProseManager ? adminPages : {}),
  };
  const manualPages = membership?.manualOverride
    ? {
        feedback: true,
        exams: true,
        discussions: true,
        archive: true,
        hallOfFame: true,
        leaderboard: true,
      }
    : {};
  const pages = {
    ...basePages,
    ...manualPages,
    ...(membership?.pageAccess || {}),
  };
  const actionsMap = roleDefinition.permissions?.actions || {};
  const actionsResolved = ROLE_ACTION_KEYS.reduce(
    (next, key) => ({
      ...next,
      [key]: isProseManager || !!actionsMap[key],
    }),
    {}
  );
  return {
    role: roleDefinition,
    roleId: roleDefinition.id,
    roleLabel: roleDefinition.label,
    roleRank: roleDefinition.rank,
    pages,
    actions: actionsResolved,
    examAccess: isProseManager
      ? { mode: 'all', examIds: [] }
      : roleDefinition.permissions?.examAccess || { mode: 'all', examIds: [] },
  };
};

export const hasPermission = (membership, organization, permission) => {
  if (!isApprovedMembership(membership)) return false;
  if (isWorkspaceGovernanceManager(membership, organization) && PROTECTED_MANAGER_PERMISSIONS.includes(permission)) return true;
  return !!resolveEffectivePermissions(membership, organization).actions[permission];
};

export const canManageWorkspace = (membership, organization = null) =>
  isProseManagerMembership(membership, organization) ||
  hasPermission(membership, organization, 'workspace.settings') ||
  hasPermission(membership, organization, 'roles.manage');

// Channel creation is its own Settings permission. P.R.O.S.E Managers always
// have it; Admins and custom roles get it only while discussions.manageBoards
// is on. Admins are manager-equivalent elsewhere, so this permission is
// checked explicitly instead of using isProseManagerMembership.
export const canManageDiscussionBoards = (membership, organization = null) => {
  if (!isApprovedMembership(membership)) return false;
  if (isWorkspaceGovernanceManager(membership, organization)) return true;
  return Boolean(
    getRoleDefinition(membership.role, organization)?.permissions?.actions?.[
      'discussions.manageBoards'
    ]
  );
};

export const canAdministerContent = (membership, organization = null) =>
  isProseManagerMembership(membership, organization) || hasPermission(membership, organization, 'content.manage');

// Per-exam access sits alongside action permissions: a role can be limited to
// a named set of exams without losing its other workspace capabilities.
export const canAccessExam = (membership, organization, examId) => {
  if (!isApprovedMembership(membership)) return false;
  if (isWorkspaceGovernanceManager(membership, organization)) return true;
  const access = resolveEffectivePermissions(membership, organization).examAccess;
  if (!access || access.mode !== 'selected') return true;
  return access.examIds.map(String).includes(String(examId));
};

export const hasFeatureAccess = (membership, organization, feature) => {
  if (!isApprovedMembership(membership)) return false;
  if (isWorkspaceGovernanceManager(membership, organization)) return true;
  const effective = resolveEffectivePermissions(membership, organization);
  if (Array.isArray(feature)) {
    return feature.some((f) => effective.pages[f] !== false && !!effective.pages[f]);
  }
  return effective.pages[feature] !== false && !!effective.pages[feature];
};

export const serializeMembership = (membership, organization = null) => {
  if (!membership) return null;
  const effective = resolveEffectivePermissions(membership, organization);
  return {
    id: membership.id,
    organizationId: membership.organizationId,
    role: effective.roleId || membership.role || 'contributor',
    roleLabel: effective.roleLabel,
    roleRank: effective.roleRank,
    roleDefinition: effective.role,
    status: membership.status || 'pending',
    pageAccess: effective.pages,
    permissions: effective.actions,
    manualOverride: !!membership.manualOverride,
    acceptedProblemCount: membership.acceptedProblemCount || 0,
    badge: membership.badge || null,
    badgeColor: membership.badgeColor || null,
    onboardingComplete: !!membership.onboardingComplete,
    approvedAt: membership.approvedAt,
    createdAt: membership.createdAt,
    updatedAt: membership.updatedAt,
    featureAccess: {
      dashboard: hasFeatureAccess(membership, organization, 'dashboard'),
      write: hasFeatureAccess(membership, organization, 'write'),
      inventory: hasFeatureAccess(membership, organization, 'inventory'),
      feedback: hasFeatureAccess(membership, organization, 'feedback'),
      exams: hasFeatureAccess(membership, organization, 'exams'),
      discussions: hasFeatureAccess(membership, organization, 'discussions'),
      archive: hasFeatureAccess(membership, organization, 'archive'),
      hallOfFame: hasFeatureAccess(membership, organization, 'hallOfFame'),
      leaderboard: hasFeatureAccess(membership, organization, 'leaderboard'),
      admin:
        hasFeatureAccess(membership, organization, 'admin') || canAdministerContent(membership, organization),
    },
  };
};

export const requireAdminUser = async (prisma, userId) => {
  if (!userId) return false;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      activeOrganizationId: true,
      organizationMemberships: {
        include: { organization: { include: organizationInclude } },
      },
    },
  });
  const membership = user?.organizationMemberships?.find(
    (entry) => entry.organizationId === user.activeOrganizationId
  );
  if (!membership) return false;
  return (
    canAdministerContent(membership, membership.organization) ||
    canManageWorkspace(membership, membership.organization)
  );
};

export const requireManagerUser = async (prisma, userId, permission = null) => {
  if (!userId) return false;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      activeOrganizationId: true,
      organizationMemberships: {
        include: { organization: { include: organizationInclude } },
      },
    },
  });
  const membership = user?.organizationMemberships?.find(
    (entry) => entry.organizationId === user.activeOrganizationId
  );
  if (!membership) return false;
  if (permission) return hasPermission(membership, membership.organization, permission);
  return canManageWorkspace(membership, membership.organization);
};

export const sanitizeHexColor = (value, fallback) => {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toUpperCase() : fallback;
};

export const sanitizeThemePalette = (input = {}, defaults = DEFAULT_LIGHT_THEME) => {
  const source = input && typeof input === 'object' ? input : {};
  return THEME_COLOR_FIELDS.reduce(
    (next, key) => ({
      ...next,
      [key]: sanitizeHexColor(source[key], defaults[key]),
    }),
    {}
  );
};
