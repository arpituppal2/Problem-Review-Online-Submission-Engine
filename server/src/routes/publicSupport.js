import express from 'express';
import { sendError } from '../lib/apiError.js';
import prisma from '../lib/db.js';
import { supportMessageSecureData, supportTicketSecureData } from '../lib/secureRecords.js';
import { sendTransactionalEmail } from '../lib/mail.js';
import { PROSE_SETUP_CONTACT_EMAIL, PROSE_OWNER_EMAILS } from '../config/env.js';

const router = express.Router();

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const AUDIENCES = ['organizer', 'student', 'parent', 'competitor', 'writer', 'school'];
const AUDIENCE_CATEGORY = {
  organizer: 'setup',
  writer: 'setup',
  school: 'setup',
  student: 'other',
  parent: 'other',
  competitor: 'other',
};

router.post('/tickets', async (req, res) => {
  try {
    const fullName = String(req.body.fullName || '').trim();
    const replyEmail = String(req.body.email || '')
      .trim()
      .toLowerCase();
    const question = String(req.body.question || '').trim();
    const audience = AUDIENCES.includes(req.body.audience) ? req.body.audience : 'organizer';
    const currentPath = String(req.body.currentPath || '')
      .trim()
      .slice(0, 500);

    if (!fullName || !replyEmail || !question) {
      return sendError(
        res,
        400,
        'FULL_NAME_REPLY_EMAIL_AND_QUESTION_ARE_REQUIRED',
        'Full name, reply email, and question are required.'
      );
    }
    if (!emailPattern.test(replyEmail)) {
      return sendError(res, 400, 'ENTER_A_VALID_REPLY_EMAIL', 'Enter a valid reply email.');
    }

    const safeName = fullName.slice(0, 120);
    const safeEmail = replyEmail.slice(0, 160);
    const safeQuestion = question.slice(0, 5000);
    const body = [`Full name: ${safeName}`, `Reply email: ${safeEmail}`, `Audience: ${audience}`, '', safeQuestion].join('\n');

    const ticket = await prisma.supportTicket.create({
      data: {
        organizationId: null,
        userId: null,
        category: AUDIENCE_CATEGORY[audience],
        status: 'open',
        currentPath: currentPath || '/contact',
        ...supportTicketSecureData({
          subject: `Public support request (${audience}): ${safeName}`,
          body,
        }),
        messages: {
          create: {
            authorId: null,
            authorRole: 'visitor',
            ...supportMessageSecureData(body),
          },
        },
      },
      select: { id: true },
    });

    const ownerRecipients = Array.from(
      new Set(
        [PROSE_SETUP_CONTACT_EMAIL, ...PROSE_OWNER_EMAILS]
          .map((e) => String(e || '').trim())
          .filter((e) => e && e.includes('@'))
      )
    );

    sendTransactionalEmail({
      to: ownerRecipients,
      replyTo: safeEmail,
      subject: `[PROSE Inquiry] (${audience}) ${safeName}`,
      text: [
        `New inquiry received on PROSE:`,
        `----------------------------------------`,
        `Name: ${safeName}`,
        `Email: ${safeEmail}`,
        `Role: ${audience}`,
        `Submitted From: ${currentPath || '/contact'}`,
        `----------------------------------------`,
        ``,
        safeQuestion,
        ``,
        `----------------------------------------`,
        `Ticket ID: ${ticket.id}`,
      ].join('\n'),
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; color: #1e293b;">
          <h2 style="color: #0f172a; border-bottom: 1px solid #e2e8f0; padding-bottom: 12px;">New PROSE Inquiry</h2>
          <p style="margin: 4px 0;"><strong>Name:</strong> ${safeName}</p>
          <p style="margin: 4px 0;"><strong>Email:</strong> <a href="mailto:${safeEmail}">${safeEmail}</a></p>
          <p style="margin: 4px 0;"><strong>Role:</strong> ${audience}</p>
          <p style="margin: 4px 0;"><strong>Submitted From:</strong> ${currentPath || '/contact'}</p>
          <div style="margin-top: 16px; padding: 16px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; white-space: pre-wrap; font-size: 14px; line-height: 1.6;">${safeQuestion.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</div>
          <p style="margin-top: 16px; color: #94a3b8; font-size: 12px;">Ticket ID: ${ticket.id}</p>
        </div>
      `,
    }).catch((err) => {
      console.error('Failed to send public inquiry email notification via Resend:', err);
    });

    return res.json({ ok: true, ticketId: ticket.id });
  } catch (error) {
    console.error('Public support ticket create error:', error);
    return sendError(res, 500, 'FAILED_TO_SUBMIT_SUPPORT_REQUEST', 'Failed to submit support request.');
  }
});

export default router;
