import crypto from 'node:crypto';
import express from 'express';
import { sendError } from '../lib/apiError.js';
import prisma from '../lib/db.js';
import { authenticate } from '../middleware/auth.js';
import { canAdministerContent, canManageWorkspace, getCurrentMembership } from '../lib/organization.js';
import { emailIdentityFilters, isOwnerEmail, normalizeEmail } from '../lib/security.js';
import { notifyWorkspaceStaff, sendTransactionalEmail } from '../lib/mail.js';
import { PROSE_SETUP_CONTACT_EMAIL, PROSE_OWNER_EMAILS } from '../config/env.js';
import {
  serializeSupportTicket,
  serializeUser,
  supportMessageSecureData,
  supportTicketSecureData,
} from '../lib/secureRecords.js';

const router = express.Router();

const VALID_CATEGORIES = ['feedback', 'bug', 'feature', 'question', 'setup', 'password', 'access', 'security', 'other'];
const VALID_STATUSES = ['open', 'in_progress', 'waiting', 'closed'];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INBOUND_SUBJECT_MAX = 300;
const INBOUND_BODY_MAX = 10000;
const INBOUND_AUTHOR_TAG_MAX = 80;

const supportOwnerRecipients = () => {
  const recipients = Array.from(
    new Set(
      [PROSE_SETUP_CONTACT_EMAIL, ...PROSE_OWNER_EMAILS]
        .map((e) => String(e || '').trim())
        .filter((e) => e && e.includes('@'))
    )
  );
  return recipients;
};

const ticketInclude = {
  organization: { select: { id: true, slug: true, name: true, shortName: true } },
  user: {
    select: {
      id: true,
      email: true,
      emailCiphertext: true,
      firstName: true,
      firstNameCiphertext: true,
      lastName: true,
      lastNameCiphertext: true,
      initials: true,
    },
  },
  messages: {
    include: {
      author: {
        select: {
          id: true,
          email: true,
          emailCiphertext: true,
          firstName: true,
          firstNameCiphertext: true,
          lastName: true,
          lastNameCiphertext: true,
          initials: true,
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  },
};

const getActor = async (req) => {
  const user = await prisma.user.findUnique({
    where: { id: req.userId },
    select: {
      id: true,
      email: true,
      emailCiphertext: true,
      firstName: true,
      firstNameCiphertext: true,
      lastName: true,
      lastNameCiphertext: true,
      initials: true,
      activeOrganizationId: true,
    },
  });
  const safeUser = serializeUser(user);
  const owner = !!req.ownerMode && isOwnerEmail(safeUser?.email);
  return { user, safeUser, owner };
};

const getAccess = async (req) => {
  const actor = await getActor(req);
  if (actor.owner) return { ...actor, membership: null, organizationId: null, staff: true };
  const membership = actor.user?.id ? await getCurrentMembership(prisma, actor.user.id) : null;
  return {
    ...actor,
    membership,
    organizationId: membership?.organizationId || actor.user?.activeOrganizationId || null,
    staff: canManageWorkspace(membership) || canAdministerContent(membership),
  };
};

const visibleTicketWhere = (access) => {
  // The owner panel is for global/account concerns, not team-internal noise.
  // Team support requests (including password resets and access requests) are
  // handled by each workspace's own staff. Public contact inquiries arrive via
  // the public support route with `organizationId: null` and are the only
  // tickets the owner needs to see.
  if (access.owner) return { organizationId: null };
  if (access.staff && access.organizationId) return { organizationId: access.organizationId };
  return { userId: access.user?.id || '' };
};

const canUseTicket = (ticket, access) => {
  if (access.owner) return true;
  if (access.staff && ticket.organizationId === access.organizationId) return true;
  return ticket.userId === access.user?.id;
};

const actorRole = (access) => {
  if (access.owner) return 'owner';
  if (canManageWorkspace(access.membership)) return 'prose_manager';
  if (canAdministerContent(access.membership)) return 'admin';
  return 'user';
};

const serializeTicketForAccess = (ticket, access) => {
  const safe = serializeSupportTicket(ticket);
  if (!access.staff && !access.owner) {
    delete safe.organization;
    delete safe.organizationId;
  }
  return safe;
};

router.get('/tickets', authenticate, async (req, res) => {
  try {
    const access = await getAccess(req);
    const status = VALID_STATUSES.includes(String(req.query.status)) ? String(req.query.status) : null;
    const where = { ...visibleTicketWhere(access), ...(status ? { status } : {}) };
    const tickets = await prisma.supportTicket.findMany({
      where,
      include: ticketInclude,
      orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
      take: 200,
    });
    res.json(tickets.map((ticket) => serializeTicketForAccess(ticket, access)));
  } catch (error) {
    console.error('Support ticket list error:', error);
    sendError(res, 500, 'FAILED_TO_LOAD_SUPPORT_TICKETS', 'Failed to load support tickets.');
  }
});

router.post('/tickets', authenticate, async (req, res) => {
  try {
    const access = await getAccess(req);
    const subject = String(req.body.subject || '').trim();
    const body = String(req.body.body || '').trim();
    if (!subject || !body)
      return sendError(res, 400, 'SUBJECT_AND_MESSAGE_ARE_REQUIRED', 'Subject and message are required.');
    const category = VALID_CATEGORIES.includes(req.body.category) ? req.body.category : 'feedback';
    const ticket = await prisma.supportTicket.create({
      data: {
        organizationId: access.organizationId,
        userId: access.user?.id || null,
        category,
        currentPath: req.body.currentPath ? String(req.body.currentPath).slice(0, 500) : null,
        ...supportTicketSecureData({ subject, body }),
        messages: {
          create: {
            authorId: access.user?.id || null,
            authorRole: actorRole(access),
            ...supportMessageSecureData(body),
          },
        },
      },
      include: ticketInclude,
    });

    const ownerRecipients = supportOwnerRecipients();
    const senderEmail = access.user?.email || 'authenticated-user';
    sendTransactionalEmail({
      to: ownerRecipients,
      replyTo: senderEmail.includes('@') ? senderEmail : undefined,
      subject: `[P.R.O.S.E Ticket: ${category}] ${subject}`,
      text: `New support ticket from ${senderEmail} (${category}):\n\nSubject: ${subject}\n\n${body}\n\nTicket ID: ${ticket.id}`,
    }).catch((err) => console.error('Failed to notify owner of support ticket:', err));

    res.json(serializeTicketForAccess(ticket, access));
  } catch (error) {
    console.error('Support ticket create error:', error);
    sendError(res, 500, 'FAILED_TO_SUBMIT_FEEDBACK', 'Failed to submit feedback.');
  }
});

router.post('/tickets/:id/messages', authenticate, async (req, res) => {
  try {
    const access = await getAccess(req);
    const ticket = await prisma.supportTicket.findUnique({ where: { id: req.params.id } });
    if (!ticket || !canUseTicket(ticket, access))
      return sendError(res, 404, 'TICKET_NOT_FOUND', 'Ticket not found.');
    const body = String(req.body.body || '').trim();
    if (!body) return sendError(res, 400, 'REPLY_IS_REQUIRED', 'Reply is required.');
    const nextStatus =
      (access.staff || access.owner) && VALID_STATUSES.includes(req.body.status)
        ? req.body.status
        : access.staff || access.owner
          ? 'in_progress'
          : 'open';
    await prisma.supportTicketMessage.create({
      data: {
        ticketId: ticket.id,
        authorId: access.user?.id || null,
        authorRole: actorRole(access),
        ...supportMessageSecureData(body),
      },
    });
    // Email the workspace's managers when a non-staff user sends a message, so
    // communication is not missed when they are outside the app. Fire-and-
    // forget: never blocks or fails the reply.
    if (actorRole(access) === 'user' && ticket.organizationId) {
      notifyWorkspaceStaff(prisma, ticket.organizationId, {
        subject: `P.R.O.S.E: new message on your ${ticket.category || 'support'} ticket`,
        text: `A user replied to a support ticket:\n\n${body}`,
      }).catch(() => {});
    }
    const updated = await prisma.supportTicket.update({
      where: { id: ticket.id },
      data: { status: nextStatus },
      include: ticketInclude,
    });
    res.json(serializeTicketForAccess(updated, access));
  } catch (error) {
    console.error('Support ticket reply error:', error);
    sendError(res, 500, 'FAILED_TO_REPLY_TO_SUPPORT_TICKET', 'Failed to reply to support ticket.');
  }
});

router.patch('/tickets/:id', authenticate, async (req, res) => {
  try {
    const access = await getAccess(req);
    const ticket = await prisma.supportTicket.findUnique({ where: { id: req.params.id } });
    if (!ticket || !canUseTicket(ticket, access))
      return sendError(res, 404, 'TICKET_NOT_FOUND', 'Ticket not found.');
    if (!access.staff && !access.owner)
      return sendError(res, 403, 'STAFF_ACCESS_REQUIRED', 'Staff access required.');
    const status = VALID_STATUSES.includes(req.body.status) ? req.body.status : ticket.status;
    const updated = await prisma.supportTicket.update({
      where: { id: ticket.id },
      data: { status },
      include: ticketInclude,
    });
    res.json(serializeTicketForAccess(updated, access));
  } catch (error) {
    console.error('Support ticket update error:', error);
    sendError(res, 500, 'FAILED_TO_UPDATE_SUPPORT_TICKET', 'Failed to update support ticket.');
  }
});

router.delete('/tickets/:id', authenticate, async (req, res) => {
  try {
    const access = await getAccess(req);
    const ticket = await prisma.supportTicket.findUnique({ where: { id: req.params.id } });
    if (!ticket || !canUseTicket(ticket, access))
      return sendError(res, 404, 'TICKET_NOT_FOUND', 'Ticket not found.');
    if (!access.staff && !access.owner)
      return sendError(res, 403, 'STAFF_ACCESS_REQUIRED', 'Staff access required.');

    await prisma.supportTicketMessage.deleteMany({ where: { ticketId: ticket.id } });
    await prisma.supportTicket.delete({ where: { id: ticket.id } });
    res.json({ message: 'Support ticket deleted.' });
  } catch (error) {
    console.error('Support ticket delete error:', error);
    sendError(res, 500, 'FAILED_TO_DELETE_SUPPORT_TICKET', 'Failed to delete support ticket.');
  }
});

/* ── Inbound support email webhook ─────────────────────────────────── */
// Mounted in index.js BEFORE the user-authenticated /api/support router.
// Providers authenticate with SUPPORT_INBOUND_SECRET (constant-time shared
// secret), never with a user JWT. Requests fail closed when the secret is unset.
const inboundSecret = () => String(process.env.SUPPORT_INBOUND_SECRET || '');

const safeSecretEqual = (left, right) => {
  const a = crypto.createHash('sha256').update(String(left || ''), 'utf8').digest();
  const b = crypto.createHash('sha256').update(String(right || ''), 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
};

const suppliedInboundSecret = (req) => {
  const direct =
    req.get('x-support-inbound-secret') ||
    req.get('x-prose-support-secret') ||
    req.get('x-webhook-secret');
  if (direct) return String(direct).trim();
  const bearer = String(req.get('authorization') || '').match(/^Bearer\s+(.+)$/i)?.[1];
  return bearer ? bearer.trim() : '';
};

const resolveInboundStaffRole = async (fromEmail, user, ticket) => {
  if (isOwnerEmail(fromEmail)) return 'owner';
  if (!user?.id || !ticket?.organizationId) return null;
  const membership = await prisma.organizationMembership.findFirst({
    where: { userId: user.id, organizationId: ticket.organizationId, status: 'approved' },
    include: { organization: true },
  });
  if (!membership) return null;
  const organization = membership.organization || null;
  if (canManageWorkspace(membership, organization)) return 'prose_manager';
  if (canAdministerContent(membership, organization)) return 'admin';
  return null;
};

export const handleInboundSupportEmail = async (req, res) => {
  try {
    const expectedSecret = inboundSecret();
    if (!expectedSecret) {
      return sendError(
        res,
        503,
        'INBOUND_EMAIL_NOT_CONFIGURED',
        'Inbound support email is not configured.'
      );
    }
    if (!safeSecretEqual(suppliedInboundSecret(req), expectedSecret)) {
      return sendError(res, 401, 'INVALID_WEBHOOK_SECRET', 'Invalid webhook secret.');
    }

    const payload = req.body && typeof req.body === 'object' ? req.body : {};
    const fromRaw = String(payload.from ?? payload.sender ?? '').trim();
    const matchEmail = fromRaw.match(/<([^>]+)>/) || [null, fromRaw];
    const fromEmail = normalizeEmail(String(matchEmail[1] || '').trim()).slice(0, 254);
    if (!fromRaw || !fromEmail || !EMAIL_PATTERN.test(fromEmail)) {
      return sendError(res, 400, 'VALID_FROM_EMAIL_REQUIRED', 'A valid sender email is required.');
    }

    const rawSubject = String(payload.subject || 'Support request').trim();
    const subject = (rawSubject || 'Support request').slice(0, INBOUND_SUBJECT_MAX);
    const textBody = String(payload.text ?? payload.body ?? payload.html ?? '')
      .trim()
      .slice(0, INBOUND_BODY_MAX);
    const authorTag = String(payload.authorTag || payload.author || '')
      .trim()
      .slice(0, INBOUND_AUTHOR_TAG_MAX);
    if (!textBody) {
      return sendError(res, 400, 'BODY_REQUIRED', 'A message body is required.');
    }
    const senderLabel = authorTag ? `${authorTag} <${fromEmail}>` : fromEmail;

    // Check if subject references an existing ticket e.g. [Ticket #clxyz123] or Ticket #clxyz123
    const ticketMatch = subject.match(/Ticket\s*#([a-zA-Z0-9_-]+)/i);
    let matchedTicket = null;
    if (ticketMatch?.[1]) {
      matchedTicket = await prisma.supportTicket.findUnique({
        where: { id: ticketMatch[1] },
        include: ticketInclude,
      });
    }

    // Resolve user by email if they have an account (all email eras, incl. blind index)
    const matchedUser = await prisma.user.findFirst({
      where: { OR: emailIdentityFilters(fromEmail) },
      select: { id: true, activeOrganizationId: true },
    });

    if (matchedTicket) {
      const ownsTicket = Boolean(
        matchedUser?.id && matchedTicket.userId && matchedUser.id === matchedTicket.userId
      );
      const staffRole = await resolveInboundStaffRole(fromEmail, matchedUser, matchedTicket);
      if (!ownsTicket && !staffRole) {
        return sendError(
          res,
          403,
          'SENDER_NOT_AUTHORIZED',
          'This sender cannot reply to that ticket.'
        );
      }
      const authorRole = staffRole || 'user';
      await prisma.supportTicketMessage.create({
        data: {
          ticketId: matchedTicket.id,
          authorId: matchedUser?.id || null,
          authorRole,
          ...supportMessageSecureData(textBody),
        },
      });

      await prisma.supportTicket.update({
        where: { id: matchedTicket.id },
        data: { status: 'open' },
      });

      if (matchedTicket.organizationId) {
        notifyWorkspaceStaff(prisma, matchedTicket.organizationId, {
          subject: `P.R.O.S.E: new inbound email reply on Ticket #${matchedTicket.id}`,
          text: `Inbound email reply from ${senderLabel}:\n\n${textBody}`,
        }).catch(() => {});
      }

      return res.json({ success: true, ticketId: matchedTicket.id, action: 'appended' });
    }

    // Otherwise create a new support ticket. Public (null-org) senders are
    // visitors; known accounts keep their user id/org.
    const orgId = matchedUser?.activeOrganizationId || null;
    const userId = matchedUser?.id || null;
    const authorRole = userId ? 'user' : 'visitor';
    const ticket = await prisma.supportTicket.create({
      data: {
        organizationId: orgId,
        userId,
        category: 'feedback',
        status: 'open',
        currentPath: 'email-inbound',
        ...supportTicketSecureData({ subject, body: textBody }),
        messages: {
          create: {
            authorId: userId,
            authorRole,
            ...supportMessageSecureData(textBody),
          },
        },
      },
    });

    if (orgId) {
      notifyWorkspaceStaff(prisma, orgId, {
        subject: `P.R.O.S.E: new support ticket from ${senderLabel}: ${subject}`,
        text: `A new support ticket was received via email from ${senderLabel}:\n\nSubject: ${subject}\n\n${textBody}`,
      }).catch(() => {});
    } else {
      sendTransactionalEmail({
        to: supportOwnerRecipients(),
        replyTo: fromEmail,
        subject: `[P.R.O.S.E Ticket: email] ${subject}`,
        text: `New public support ticket from ${senderLabel}:\n\nSubject: ${subject}\n\n${textBody}\n\nTicket ID: ${ticket.id}`,
      }).catch((err) => console.error('Failed to notify owner of inbound support ticket:', err));
    }

    res.json({ success: true, ticketId: ticket.id, action: 'created' });
  } catch (error) {
    console.error('Inbound support email error:', error);
    sendError(res, 500, 'FAILED_TO_PROCESS_INBOUND_EMAIL', 'Failed to process inbound support email.');
  }
};

export default router;
