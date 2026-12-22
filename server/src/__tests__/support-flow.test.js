// Public support ticket flow: visitor contact form → owner panel visibility,
// plus org isolation (team staff only see their own org's tickets, and the
// owner never sees team-internal tickets like password resets).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';

process.env.PROSE_FIELD_ENCRYPTION_KEY = process.env.PROSE_FIELD_ENCRYPTION_KEY || 'test-encryption-key';

const url = process.env.DATABASE_URL || process.env.DIRECT_URL;
const hasDb = async () => {
  if (!url) return false;
  const { default: pg } = await import('pg');
  const p = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 2000 });
  try {
    await p.query('select 1');
    await p.end();
    return true;
  } catch {
    await p.end().catch(() => {});
    return false;
  }
};

const dbReady = await hasDb();
const describeDb = dbReady ? describe : describe.skip;

describeDb('public support tickets vs live DB', () => {
  let prisma;
  let org;
  let staffToken;
  let visitorTicketId;
  let orgTicketId;

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const { sign } = await import('jsonwebtoken');

    org = await prisma.organization.create({
      data: { slug: `support-${Date.now()}`, name: 'Support Test', shortName: 'ST', updatedAt: new Date() },
    });
    const staff = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `support-staff-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'S',
        lastName: 'Taff',
        initials: 'ST',
        mathExp: '',
        updatedAt: new Date(),
      },
    });
    await prisma.organizationMembership.create({
      data: {
        userId: staff.id,
        organizationId: org.id,
        role: 'prose_manager',
        status: 'approved',
        updatedAt: new Date(),
      },
    });
    await prisma.user.update({ where: { id: staff.id }, data: { activeOrganizationId: org.id } });
    staffToken = sign(
      { userId: staff.id, sessionVersion: staff.sessionVersion, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );

    // Visitor contact form → public route (no auth).
    const submit = await request(app)
      .post('/api/public/support/tickets')
      .send({ fullName: 'Alice Visitor', email: 'alice@example.com', question: 'How do I get a demo?' });
    expect(submit.status).toBe(200);
    visitorTicketId = submit.body.ticketId;

    // A team-internal ticket (e.g. password reset flow) for the org.
    const internal = await prisma.supportTicket.create({
      data: {
        organizationId: org.id,
        userId: staff.id,
        category: 'password',
        status: 'open',
        subject: 'Password reset request',
        body: 'Help me reset',
        messages: { create: { authorId: staff.id, authorRole: 'user', body: 'Help' } },
      },
      select: { id: true },
    });
    orgTicketId = internal.id;
  }, 30000);

  afterAll(async () => {
    // Delete tickets explicitly BEFORE the org: SupportTicket.organization is
    // SetNull (not cascade), so deleting the org would orphan the internal
    // ticket as a null-org row and leak it into the live DB.
    if (orgTicketId) await prisma.supportTicket.delete({ where: { id: orgTicketId } }).catch(() => {});
    if (visitorTicketId)
      await prisma.supportTicket.delete({ where: { id: visitorTicketId } }).catch(() => {});
    if (org) await prisma.organization.delete({ where: { id: org.id } }).catch(() => {});
    await prisma?.$disconnect();
  });

  it('creates a public ticket with null org (visible to the owner panel)', async () => {
    const ticket = await prisma.supportTicket.findUnique({ where: { id: visitorTicketId } });
    expect(ticket).toBeTruthy();
    expect(ticket.organizationId).toBeNull();
    expect(ticket.category).toBe('setup');
  });

  it('team staff sees only their own org tickets — not public contact inquiries', async () => {
    const res = await request(app).get('/api/support/tickets').set('authorization', `Bearer ${staffToken}`);
    expect(res.status).toBe(200);
    const ids = res.body.map((t) => t.id);
    expect(ids).toContain(orgTicketId);
    expect(ids).not.toContain(visitorTicketId);
  });

  it('rejects invalid contact submissions', async () => {
    const bad = await request(app).post('/api/public/support/tickets').send({ fullName: 'X' });
    expect(bad.status).toBe(400);
    const badEmail = await request(app)
      .post('/api/public/support/tickets')
      .send({ fullName: 'X', email: 'not-an-email', question: 'Hi' });
    expect(badEmail.status).toBe(400);
  });

  it('allows staff to delete a support ticket or request note', async () => {
    const temp = await prisma.supportTicket.create({
      data: {
        organizationId: org.id,
        category: 'access',
        status: 'closed',
        subject: 'Access note to delete',
        body: 'Delete me',
      },
    });
    const delRes = await request(app)
      .delete(`/api/support/tickets/${temp.id}`)
      .set('authorization', `Bearer ${staffToken}`);
    expect(delRes.status).toBe(200);

    // The DELETE response can finish before its RLS transaction commits, so a
    // single immediate read is racy under parallel DB load.
    await expect
      .poll(() => prisma.supportTicket.findUnique({ where: { id: temp.id } }), { timeout: 2000 })
      .toBeNull();
  });
});
