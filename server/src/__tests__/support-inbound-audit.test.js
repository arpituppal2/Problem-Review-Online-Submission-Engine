import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { readFileSync } from 'node:fs';

vi.mock('../middleware/auth.js', () => ({
  authenticate: (_req, _res, next) => next(),
}));

vi.mock('../lib/db.js', () => {
  const db = {
    supportTicket: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      findMany: vi.fn(),
      delete: vi.fn(),
    },
    supportTicketMessage: { create: vi.fn(), deleteMany: vi.fn() },
    user: { findUnique: vi.fn(), findFirst: vi.fn() },
    organizationMembership: { findFirst: vi.fn() },
  };
  return { default: db, privilegedDb: db, rlsClient: null };
});

vi.mock('../lib/organization.js', () => ({
  canAdministerContent: vi.fn(() => false),
  canManageWorkspace: vi.fn(() => false),
  getCurrentMembership: vi.fn(async () => null),
}));

vi.mock('../lib/security.js', () => ({
  emailIdentityFilters: vi.fn((email) => [{ email }, { emailHash: `hash:${email}` }]),
  isOwnerEmail: vi.fn((email) => String(email).toLowerCase() === 'owner@example.test'),
  normalizeEmail: vi.fn((email) => String(email || '').trim().toLowerCase()),
}));

vi.mock('../lib/mail.js', () => ({
  notifyWorkspaceStaff: vi.fn(async () => {}),
  sendTransactionalEmail: vi.fn(async () => {}),
}));

vi.mock('../lib/secureRecords.js', () => ({
  serializeSupportTicket: vi.fn((ticket) => ticket),
  serializeUser: vi.fn((user) => user),
  supportMessageSecureData: vi.fn((body) => ({ body })),
  supportTicketSecureData: vi.fn(({ subject, body }) => ({ subject, body })),
}));

vi.mock('../config/env.js', () => ({
  PROSE_SETUP_CONTACT_EMAIL: 'setup@example.test',
  PROSE_OWNER_EMAILS: ['owner@example.test'],
}));

import db from '../lib/db.js';
import { canAdministerContent, canManageWorkspace } from '../lib/organization.js';
import { notifyWorkspaceStaff, sendTransactionalEmail } from '../lib/mail.js';
import { handleInboundSupportEmail } from '../routes/support.js';

const app = express();
app.use(express.json());
app.post('/api/support/inbound-email', handleInboundSupportEmail);

const postInbound = (payload, secret = 'test-inbound-secret') =>
  request(app)
    .post('/api/support/inbound-email')
    .set('x-support-inbound-secret', secret)
    .send(payload);

beforeEach(() => {
  vi.clearAllMocks();
  process.env.SUPPORT_INBOUND_SECRET = 'test-inbound-secret';
  canAdministerContent.mockReturnValue(false);
  canManageWorkspace.mockReturnValue(false);
});

afterAll(() => {
  delete process.env.SUPPORT_INBOUND_SECRET;
});

describe('signed inbound support email webhook', () => {
  it('fails closed when no inbound secret is configured', async () => {
    delete process.env.SUPPORT_INBOUND_SECRET;

    const res = await postInbound({ from: 'user@example.test', text: 'hello' });

    expect(res.status).toBe(503);
    expect(res.body.error?.code).toBe('INBOUND_EMAIL_NOT_CONFIGURED');
    expect(db.supportTicket.create).not.toHaveBeenCalled();
    expect(db.supportTicketMessage.create).not.toHaveBeenCalled();
  });

  it('rejects requests without the valid shared secret', async () => {
    const res = await postInbound({ from: 'user@example.test', text: 'hello' }, 'wrong');

    expect(res.status).toBe(401);
    expect(res.body.error?.code).toBe('INVALID_WEBHOOK_SECRET');
    expect(db.user.findFirst).not.toHaveBeenCalled();
  });

  it('rejects a spoofed sender trying to append to someone else’s ticket', async () => {
    db.supportTicket.findUnique.mockResolvedValue({
      id: 'ticket-1',
      userId: 'real-owner',
      organizationId: 'org-1',
      status: 'open',
    });
    db.user.findFirst.mockResolvedValue({ id: 'attacker', activeOrganizationId: 'org-2' });
    db.organizationMembership.findFirst.mockResolvedValue(null);

    const res = await postInbound({
      from: 'attacker@example.test',
      subject: 'Re: [Ticket #ticket-1]',
      text: 'I am not the owner',
    });

    expect(res.status).toBe(403);
    expect(res.body.error?.code).toBe('SENDER_NOT_AUTHORIZED');
    expect(db.supportTicketMessage.create).not.toHaveBeenCalled();
    expect(db.supportTicket.update).not.toHaveBeenCalled();
  });

  it('appends a ticket owner reply with the real user role', async () => {
    db.supportTicket.findUnique.mockResolvedValue({
      id: 'ticket-1',
      userId: 'user-1',
      organizationId: 'org-1',
      status: 'waiting',
    });
    db.user.findFirst.mockResolvedValue({ id: 'user-1', activeOrganizationId: 'org-1' });
    db.organizationMembership.findFirst.mockResolvedValue(null);
    db.supportTicketMessage.create.mockResolvedValue({ id: 'message-1' });
    db.supportTicket.update.mockResolvedValue({ id: 'ticket-1', status: 'open' });

    const res = await postInbound({
      from: 'Owner Name <user@example.test>',
      subject: '[Ticket #ticket-1] follow up',
      text: 'Here is my answer',
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, ticketId: 'ticket-1', action: 'appended' });
    expect(db.supportTicketMessage.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        ticketId: 'ticket-1',
        authorId: 'user-1',
        authorRole: 'user',
        body: 'Here is my answer',
      }),
    });
    expect(notifyWorkspaceStaff).toHaveBeenCalledWith(
      expect.anything(),
      'org-1',
      expect.objectContaining({ subject: expect.stringContaining('Ticket #ticket-1') })
    );
  });

  it('appends a staff reply with the real manager role and organization checked', async () => {
    db.supportTicket.findUnique.mockResolvedValue({
      id: 'ticket-1',
      userId: 'user-1',
      organizationId: 'org-1',
      status: 'open',
    });
    db.user.findFirst.mockResolvedValue({ id: 'staff-1', activeOrganizationId: 'org-1' });
    db.organizationMembership.findFirst.mockResolvedValue({
      id: 'membership-1',
      role: 'prose_manager',
      status: 'approved',
      organization: { id: 'org-1' },
    });
    canManageWorkspace.mockReturnValue(true);
    db.supportTicketMessage.create.mockResolvedValue({ id: 'message-2' });
    db.supportTicket.update.mockResolvedValue({ id: 'ticket-1', status: 'open' });

    const res = await postInbound({
      from: 'staff@example.test',
      subject: 'Ticket #ticket-1',
      text: 'Staff reply',
    });

    expect(res.status).toBe(200);
    expect(db.organizationMembership.findFirst).toHaveBeenCalledWith({
      where: { userId: 'staff-1', organizationId: 'org-1', status: 'approved' },
      include: { organization: true },
    });
    expect(db.supportTicketMessage.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        authorRole: 'prose_manager',
        authorId: 'staff-1',
      }),
    });
  });

  it('caps fields, uses the visitor role, and notifies owners for public tickets', async () => {
    db.supportTicket.findUnique.mockResolvedValue(null);
    db.user.findFirst.mockResolvedValue(null);
    db.supportTicket.create.mockResolvedValue({ id: 'ticket-new' });

    const res = await postInbound({
      from: 'visitor@example.test',
      subject: 'S'.repeat(400),
      text: 'B'.repeat(12000),
      authorTag: 'T'.repeat(120),
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, ticketId: 'ticket-new', action: 'created' });
    const data = db.supportTicket.create.mock.calls[0][0].data;
    expect(data.subject).toHaveLength(300);
    expect(data.body).toHaveLength(10000);
    expect(data.organizationId).toBeNull();
    expect(data.messages.create.authorRole).toBe('visitor');
    expect(sendTransactionalEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: expect.arrayContaining(['owner@example.test']),
        replyTo: 'visitor@example.test',
        text: expect.stringContaining('Ticket ID: ticket-new'),
      })
    );
  });

  it('mounts the signed route before the authenticated support router', () => {
    const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
    const routeAt = source.indexOf("'/api/support/inbound-email'");
    const authAt = source.indexOf("app.use('/api/support', authenticate");
    expect(routeAt).toBeGreaterThan(-1);
    expect(authAt).toBeGreaterThan(-1);
    expect(routeAt).toBeLessThan(authAt);
    expect(source).toContain('handleInboundSupportEmail');
  });
});
