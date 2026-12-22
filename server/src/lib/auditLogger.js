import prisma from './db.js';

/**
 * Global audit logger for PROSE security, system errors, compile diagnostics, and owner actions.
 * Writes to PostgreSQL `SecurityAuditLog` when database is available, and falls back gracefully.
 */
export async function logSecurityAudit({
  organizationId,
  actorUserId,
  targetUserId,
  severity = 'info', // 'info' | 'warn' | 'error'
  eventType,         // e.g. 'error.crash', 'tex.compile_error', 'tex.security_block', 'auth.sessions_revoked'
  message,
  metadata = {},
  ipAddress,
}) {
  try {
    const privilegedDb = prisma.$privileged || prisma;
    if (privilegedDb?.securityAuditLog) {
      await privilegedDb.securityAuditLog.create({
        data: {
          organizationId: organizationId || null,
          actorUserId: actorUserId || null,
          targetUserId: targetUserId || null,
          severity,
          eventType: String(eventType || 'system.event').slice(0, 80),
          message: String(message || '').slice(0, 4000),
          metadata: metadata && typeof metadata === 'object' ? metadata : {},
          ipAddress: ipAddress ? String(ipAddress).slice(0, 100) : null,
        },
      });
    }
  } catch (err) {
    if (err?.code === 'P2003' || err?.message?.includes('Foreign key constraint')) {
      // If foreign key constraint failed (e.g. synthetic user or missing org), retry unlinked
      try {
        const privilegedDb = prisma.$privileged || prisma;
        await privilegedDb.securityAuditLog.create({
          data: {
            severity,
            eventType: String(eventType || 'system.event').slice(0, 80),
            message: String(message || '').slice(0, 4000),
            metadata: {
              ...(metadata && typeof metadata === 'object' ? metadata : {}),
              unlinkedActorUserId: actorUserId,
              unlinkedTargetUserId: targetUserId,
              unlinkedOrgId: organizationId,
            },
            ipAddress: ipAddress ? String(ipAddress).slice(0, 100) : null,
          },
        });
      } catch (inner) {
        console.warn('[auditLogger] Unlinked fallback write failed:', inner?.message || inner);
      }
    } else {
      console.warn('[auditLogger] Failed to write SecurityAuditLog:', err?.message || err);
    }
  }
}
