// First-party funnel telemetry (V2 onboarding gate).
// POST /api/events — fire-and-forget step events from the wizard. Optional
// auth (decodeOptionalUser): pre-verification events carry no session yet.
// Rows are immutable; the client never reads them back.
import { Router } from 'express';
import prisma from '../lib/db.js';
import { decodeOptionalUser } from '../middleware/auth.js';
import { getClientIp } from '../middleware/rateLimit.js';

const router = Router();

const MAX_METADATA_KEYS = 20;
const MAX_METADATA_STRING_LEN = 200;
const MAX_EVENT_NAME_LEN = 80;

const sanitizeMetadata = (raw) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [key, value] of Object.entries(raw).slice(0, MAX_METADATA_KEYS)) {
    if (typeof value === 'string') out[key] = value.slice(0, MAX_METADATA_STRING_LEN);
    else if (typeof value === 'number' || typeof value === 'boolean') out[key] = value;
  }
  return out;
};

router.post('/', async (req, res) => {
  try {
    const eventName = String(req.body?.eventName || '')
      .trim()
      .slice(0, MAX_EVENT_NAME_LEN);
    if (!eventName) {
      return res
        .status(400)
        .json({ error: { code: 'EVENT_NAME_REQUIRED', message: 'eventName is required.' } });
    }
    const identity = await decodeOptionalUser(req);
    const userId = identity?.userId || null;
    // SECURITY (CSO 5efe0949): organization attribution is only honored for
    // an authenticated, verified member. The anonymous path previously took
    // a client-supplied organizationId, letting anyone poison another org's
    // funnel analytics — attribution now requires proof of membership.
    let organizationId = req.body?.organizationId || null;
    if (userId && organizationId) {
      const membership = await prisma.organizationMembership
        .findUnique({
          where: {
            userId_organizationId: { userId, organizationId },
            select: { id: true },
          },
        })
        .catch(() => null);
      if (!membership) {
        return res
          .status(403)
          .json({ error: { code: 'NOT_ORG_MEMBER', message: 'Not a member of this organization.' } });
      }
    } else if (!userId) {
      organizationId = null;
    }
    // PII MINIMIZATION (CSO 5efe0949): store a truncated client IP (two
    // leading octets for IPv4, /64 for IPv6) instead of the full address.
    // Funnel analytics only need coarse geography; a full IP for anonymous
    // wizard traffic is unbounded PII retention.
    const rawIp = getClientIp(req) || '';
    const coarseIp = rawIp.includes('.')
      ? rawIp.split('.').slice(0, 2).concat('0', '0').join('.')
      : rawIp.includes(':')
        ? `${rawIp.split(':').slice(0, 4).join(':')}::`
        : null;
    await prisma.funnelEvent.create({
      data: {
        eventName,
        userId,
        organizationId: userId ? organizationId : null,
        metadata: sanitizeMetadata(req.body?.metadata),
        ipAddress: coarseIp,
      },
    });
    return res.json({ ok: true });
  } catch (error) {
    // Telemetry must never break the wizard: swallow failures, log quietly.
    console.warn('[funnel] event not recorded:', error?.message || error);
    return res.json({ ok: true });
  }
});

// Client runtime errors & render crashes reported by ErrorBoundary or window listeners
router.post('/client-error', async (req, res) => {
  try {
    const identity = await decodeOptionalUser(req);
    const userId = identity?.userId || null;
    const rawName = String(req.body?.name || 'Error').slice(0, 80);
    const rawMessage = String(req.body?.message || 'Client runtime crash').slice(0, 1000);
    const rawUrl = String(req.body?.url || '').slice(0, 500);
    const componentStack = String(req.body?.componentStack || '').slice(0, 2000);

    let organizationId = null;
    if (userId) {
      try {
        const u = await prisma.user.findUnique({
          where: { id: userId },
          select: { activeOrganizationId: true },
        });
        organizationId = u?.activeOrganizationId || null;
      } catch {}
    }

    await prisma.securityAuditLog.create({
      data: {
        eventType: 'error.client_crash',
        severity: 'error',
        message: `${rawName}: ${rawMessage}`,
        metadata: {
          name: rawName,
          url: rawUrl,
          componentStack,
          userAgent: String(req.headers['user-agent'] || '').slice(0, 300),
        },
        actorUserId: userId,
        organizationId,
        ipAddress: getClientIp(req),
      },
    }).catch((e) => {
      console.warn('[telemetry] Failed to write SecurityAuditLog client crash:', e?.message || e);
    });

    return res.json({ ok: true });
  } catch (error) {
    console.warn('[telemetry] client-error handler exception:', error?.message || error);
    return res.json({ ok: true });
  }
});

export default router;
