import { RESEND_API_KEY, RESEND_FROM } from '../config/env.js';
import { readEncrypted } from './security.js';

const RESEND_API = 'https://api.resend.com/emails';

// True only when a Resend key is present. Every send is a graceful no-op
// without it, so message/verification flows never break pre-hookup.
export const mailConfigured = () => Boolean(RESEND_API_KEY);

// Best-effort transactional email. Never throws: returns true when Resend
// accepted the send, false otherwise (unconfigured, invalid key, bad to/from).
export const sendTransactionalEmail = async ({ to, subject, text, html, replyTo }) => {
  if (!mailConfigured()) return false;
  const recipients = (Array.isArray(to) ? to : [to])
    .map((email) => String(email).trim())
    .filter((email) => email && email.includes('@'));
  if (!recipients.length || !subject) return false;
  try {
    const res = await fetch(RESEND_API, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: RESEND_FROM,
        to: recipients,
        subject,
        ...(replyTo ? { reply_to: replyTo } : {}),
        ...(text ? { text } : {}),
        ...(html ? { html } : {}),
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.warn(`[mail] Resend API error (${res.status}):`, errText);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[mail] Failed to send transactional email:', err?.message || err);
    return false;
  }
};

// Real (decrypted) email addresses of a workspace's approved PROSE Managers
// (the role that runs the workspace: `prose_manager` + approved). Empty when
// encryption is unconfigured or no managers exist.
export const workspaceStaffEmails = async (prisma, organizationId) => {
  const memberships = await prisma.organizationMembership.findMany({
    where: { organizationId, role: 'prose_manager', status: 'approved' },
    select: { user: { select: { email: true, emailCiphertext: true } } },
  });
  return memberships
    .map((m) => readEncrypted(m.user, 'email', 'emailCiphertext', m.user?.email || ''))
    .filter((email) => email && email.includes('@') && email !== '__encrypted__');
};

// Real (decrypted) email addresses of every approved workspace member, any
// role. Used for org-wide billing notices (trial ending, payment failed,
// grace, trial expired): everyone gets told, nobody sees card data.
export const workspaceMemberEmails = async (prisma, organizationId) => {
  const memberships = await prisma.organizationMembership.findMany({
    where: { organizationId, status: 'approved' },
    select: { user: { select: { email: true, emailCiphertext: true } } },
  });
  return memberships
    .map((m) => readEncrypted(m.user, 'email', 'emailCiphertext', m.user?.email || ''))
    .filter((email) => email && email.includes('@') && email !== '__encrypted__');
};

// Email every workspace manager that a message arrived. Best-effort and
// non-throwing: returns the number of recipients attempted, 0 on any miss.
export const notifyWorkspaceStaff = async (prisma, organizationId, { subject, text, html }) => {
  if (!mailConfigured()) return 0;
  try {
    const emails = await workspaceStaffEmails(prisma, organizationId);
    if (!emails.length) return 0;
    const sent = await sendTransactionalEmail({ to: emails, subject, text, html });
    return sent ? emails.length : 0;
  } catch {
    return 0;
  }
};

// Role-aware org-wide billing notice (inbox-first, email best-effort).
// Managers get the message + the manage/portal actionPath; non-managers get
// the same event + "contact your workspace admin" and NO links, prices, or
// calendar dates (member copy must stay free of card-adjacent data).
// Pass memberTitle/memberMessage as null to notify managers only (e.g.
// payment-recovered). Never throws: returns { managerCount, memberCount } and
// swallows every failure so billing webhooks/checkout never break on notify.
export const notifyOrgBilling = async (
  prisma,
  organizationId,
  { managerTitle, managerMessage, memberTitle, memberMessage, type, actionPath }
) => {
  const empty = { managerCount: 0, memberCount: 0 };
  try {
    if (!organizationId || !type) return empty;
    const memberships = await prisma.organizationMembership.findMany({
      where: { organizationId, status: 'approved' },
      select: {
        userId: true,
        role: true,
        user: { select: { email: true, emailCiphertext: true } },
      },
    });
    if (!memberships.length) return empty;
    const isManager = (m) => String(m?.role || '').toLowerCase() === 'prose_manager';
    const managers = memberships.filter(isManager);
    const members = memberships.filter((m) => !isManager(m));
    const wantsMembers = Boolean(memberTitle || memberMessage);

    const inboxRows = [];
    if (managerTitle || managerMessage) {
      for (const m of managers) {
        inboxRows.push({
          userId: m.userId,
          organizationId,
          type,
          title: managerTitle || null,
          message: managerMessage || managerTitle || type,
          actionPath: actionPath || null,
        });
      }
    }
    // Non-managers never get an actionPath (no portal/manage links leak) and
    // the caller guarantees the member copy carries no prices or dates.
    if (wantsMembers) {
      for (const m of members) {
        inboxRows.push({
          userId: m.userId,
          organizationId,
          type,
          title: memberTitle || null,
          message: memberMessage || memberTitle || type,
          actionPath: null,
        });
      }
    }
    if (inboxRows.length) {
      await prisma.notification.createMany({ data: inboxRows });
    }

    // Best-effort email mirrors the inbox rows. Unconfigured Resend (or any
    // send failure) degrades to inbox-only — never throws.
    try {
      const emailOf = (m) =>
        readEncrypted(m.user, 'email', 'emailCiphertext', m.user?.email || '');
      const clean = (list) =>
        [...new Set(list.filter((email) => email && email.includes('@') && email !== '__encrypted__'))];
      if (mailConfigured()) {
        const managerEmails = clean(managers.map(emailOf));
        if (managerEmails.length && (managerTitle || managerMessage)) {
          await sendTransactionalEmail({
            to: managerEmails,
            subject: managerTitle || 'Workspace billing update',
            text: managerMessage || undefined,
          });
        }
        if (wantsMembers) {
          const memberEmails = clean(members.map(emailOf));
          if (memberEmails.length) {
            await sendTransactionalEmail({
              to: memberEmails,
              subject: memberTitle || 'Workspace billing update',
              text: memberMessage || undefined,
            });
          }
        }
      }
    } catch {
      // inbox rows are already written; email is advisory only
    }

    return {
      managerCount: managerTitle || managerMessage ? managers.length : 0,
      memberCount: wantsMembers ? members.length : 0,
    };
  } catch {
    return empty;
  }
};
