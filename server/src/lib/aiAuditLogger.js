import prisma from './db.js';
import { readEncrypted } from './security.js';

// Demo mode in-memory store for AI prompt logs
const demoAiAuditLogs = [];
const MAX_DEMO_LOGS = 100;

/**
 * Truncates text safely to a maximum length with ellipsis.
 */
function truncate(text = '', maxLength = 250) {
  if (typeof text !== 'string') return '';
  const trimmed = text.trim();
  if (trimmed.length <= maxLength) return trimmed;
  return trimmed.slice(0, maxLength) + '…';
}

/**
 * Records an AI prompt interaction into the SecurityAuditLog system.
 */
export async function logAiPromptInteraction({
  organizationId = null,
  userId = null,
  endpoint = 'analyze-problem',
  promptSummary = '',
  problemId = null,
  problemDisplayId = null,
  model = 'nemotron-super',
  latencyMs = 0,
  tokenUsage = null,
  verdictSummary = '',
  status = 'success', // 'success' | 'rate_limited' | 'suspended' | 'error'
  error = null,
  strikeInfo = null,
  ipAddress = null,
}) {
  const isSuspendedOrAbuse = status === 'suspended' || strikeInfo?.strikeApplied;
  const severity = isSuspendedOrAbuse ? 'warning' : status === 'error' ? 'error' : 'info';
  const eventType = isSuspendedOrAbuse ? 'ai.abuse_strike' : `ai.${endpoint}`;

  const message = isSuspendedOrAbuse
    ? `SCOUT [${endpoint}]: AI access suspended for user ${userId || 'anonymous'} (Strike ${strikeInfo?.strike || 1} - ${strikeInfo?.durationLabel || '24h'}). Reason: Continual hammering.`
    : `SCOUT [${endpoint}]: Prompt processed (${latencyMs}ms, ${model}). ${problemDisplayId ? `Problem: ${problemDisplayId}.` : ''} Verdict: ${truncate(verdictSummary, 120)}`;

  const metadata = {
    endpoint,
    promptSummary: truncate(promptSummary, 500),
    problemId,
    problemDisplayId,
    model,
    latencyMs,
    tokenUsage: tokenUsage || {},
    verdictSummary: truncate(verdictSummary, 300),
    status,
    error: error ? String(error) : null,
    strikeInfo: strikeInfo || null,
  };

  const logEntry = {
    id: `ai-log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    organizationId,
    actorUserId: userId,
    targetUserId: null,
    severity,
    eventType,
    message,
    metadata,
    ipAddress,
    createdAt: new Date().toISOString(),
  };

  // 1. Maintain in-memory ring buffer (for quick demo mode & owner panel telemetry)
  demoAiAuditLogs.unshift(logEntry);
  if (demoAiAuditLogs.length > MAX_DEMO_LOGS) {
    demoAiAuditLogs.length = MAX_DEMO_LOGS;
  }

  // 2. Persist to real Prisma SecurityAuditLog if database is available
  try {
    if (prisma && prisma.securityAuditLog) {
      await prisma.securityAuditLog.create({
        data: {
          organizationId: organizationId || undefined,
          actorUserId: userId || undefined,
          severity,
          eventType,
          message,
          metadata,
          ipAddress,
        },
      });
    }
  } catch (err) {
    if (err.code === 'P2003' || err.message?.includes('Foreign key constraint')) {
      // Unlinked fallback (e.g. mock test user or unpersisted actor)
      await prisma.securityAuditLog.create({
        data: {
          severity,
          eventType,
          message,
          metadata: { ...metadata, unlinkedActorUserId: userId, unlinkedOrgId: organizationId },
          ipAddress,
        },
      }).catch(() => {});
    } else {
      console.warn('[AiAuditLogger] Failed to persist audit log to database:', err.message);
    }
  }

  return logEntry;
}

/**
 * Retrieves AI-specific audit logs from database or in-memory demo fallback.
 */
export async function getAiAuditLogs({ limit = 50, organizationId = null } = {}) {
  const boundedLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 100);

  try {
    if (prisma && prisma.securityAuditLog) {
      const dbEntries = await prisma.securityAuditLog.findMany({
        where: {
          eventType: { startsWith: 'ai.' },
          ...(organizationId ? { organizationId } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: boundedLimit,
        include: {
          actorUser: {
            select: {
              id: true,
              firstName: true,
              firstNameCiphertext: true,
              lastName: true,
              lastNameCiphertext: true,
              email: true,
              initials: true,
            },
          },
          organization: {
            select: {
              id: true,
              name: true,
              shortName: true,
            },
          },
        },
      });

      if (dbEntries && dbEntries.length > 0) {
        return dbEntries.map((e) => {
          let actorName = 'User';
          const actor = e.actorUser;
          if (actor) {
            const first = actor.firstName && actor.firstName !== '__encrypted__'
              ? actor.firstName
              : readEncrypted(actor, 'firstName', 'firstNameCiphertext', '');
            const last = actor.lastName && actor.lastName !== '__encrypted__'
              ? actor.lastName
              : readEncrypted(actor, 'lastName', 'lastNameCiphertext', '');
            actorName = `${first} ${last}`.trim() || actor.initials || actor.email || 'User';
          }

          return {
            id: e.id,
            eventType: e.eventType,
            message: e.message,
            severity: e.severity,
            actorName,
            actorEmail: e.actorUser?.email || null,
            organizationName: e.organization?.name || null,
            createdAt: e.createdAt,
            metadata: e.metadata || {},
          };
        });
      }
    }
  } catch (err) {
    console.warn('[AiAuditLogger] Could not query database for AI audit logs, using memory:', err.message);
  }

  // Fallback to in-memory entries (e.g. during demo mode)
  return demoAiAuditLogs.slice(0, boundedLimit).map((e) => ({
    ...e,
    actorName: e.actorUserId ? 'Author' : 'Anonymous',
  }));
}

export function __getDemoAiLogs() {
  return demoAiAuditLogs;
}

export function __clearDemoAiLogs() {
  demoAiAuditLogs.length = 0;
}

export default {
  logAiPromptInteraction,
  getAiAuditLogs,
  __getDemoAiLogs,
  __clearDemoAiLogs,
};
