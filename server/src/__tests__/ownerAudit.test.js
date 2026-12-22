// D6: owner audit log. Exercises the real routes end to end:
// an owner action writes an owner.* SecurityAuditLog row, GET /audit-log
// returns it newest-first with an actor name, non-owners are rejected, and
// the message/plan routes write audit rows.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';

// Set env BEFORE importing the app so env.js reads the pinned owner list.
// The app import is dynamic (below) for this reason.
process.env.PROSE_FIELD_ENCRYPTION_KEY = process.env.PROSE_FIELD_ENCRYPTION_KEY || 'test-encryption-key';
// Unique owner email per run so re-runs never collide on the unique index.
const OWNER_EMAIL = `owner-audit-${Date.now()}@test.dev`;
process.env.PROSE_OWNER_EMAILS = OWNER_EMAIL;

let app;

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

describeDb('owner audit log routes vs live DB', () => {
  let prisma;
  let org;
  let ownerToken;
  let workspaceId;
  let memberToken;

  beforeAll(async () => {
    ({ app } = await import('../index.js'));
    ({ default: prisma } = await import('../lib/db.js'));
    const { sign } = await import('jsonwebtoken');
    const { writeSecurityAudit } = await import('../lib/passwordResets.js');
    org = await prisma.organization.create({
      data: {
        slug: `owneraudit-${Date.now()}`,
        name: 'Owner Audit Test',
        shortName: 'OAT',
        updatedAt: new Date(),
      },
    });
    // Owner user — email must match the pinned owner list (set above).
    const owner = await prisma.user.create({
      data: {
        email: OWNER_EMAIL,
        password: 'x',
        firstName: 'Own',
        lastName: 'Er',
        initials: 'OE',
        mathExp: '',
        updatedAt: new Date(),
      },
    });
    ownerToken = sign(
      { userId: owner.id, ownerMode: true, sessionVersion: owner.sessionVersion, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );

    const member = await prisma.user.create({
      data: {
        email: `owner-audit-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'Mem',
        lastName: 'Ber',
        initials: 'MB',
        mathExp: '',
        updatedAt: new Date(),
      },
    });
    memberToken = sign(
      { userId: member.id, sessionVersion: member.sessionVersion, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );

    // A workspace to message + seed two audit rows via the real helper
    const workspace = await prisma.organization.create({
      data: {
        slug: `owneraudit-ws-${Date.now()}`,
        name: 'Audit Workspace',
        shortName: 'AW',
        updatedAt: new Date(),
      },
    });
    workspaceId = workspace.id;
    await prisma.organizationMembership.create({
      data: {
        userId: owner.id,
        organizationId: workspace.id,
        role: 'prose_manager',
        status: 'approved',
        updatedAt: new Date(),
      },
    });
    await writeSecurityAudit(prisma, {
      actorUserId: owner.id,
      severity: 'info',
      eventType: 'owner.workspace.plan',
      message: 'Owner set Audit Workspace to pro.',
      metadata: { workspaceId: workspace.id },
    });
    await writeSecurityAudit(prisma, {
      actorUserId: owner.id,
      severity: 'info',
      eventType: 'owner.workspace.message',
      message: 'Owner messaged 1 manager(s) of Audit Workspace.',
      metadata: { workspaceId: workspace.id },
    });
  }, 30000);

  afterAll(async () => {
    if (prisma) {
      await prisma.securityAuditLog
        .deleteMany({ where: { eventType: { startsWith: 'owner.' } } })
        .catch(() => {});
      await prisma.organizationMembership
        .deleteMany({ where: { organizationId: workspaceId } })
        .catch(() => {});
      await prisma.organization.deleteMany({ where: { id: workspaceId } }).catch(() => {});
      await prisma.organization.deleteMany({ where: { id: org.id } }).catch(() => {});
      await prisma.$disconnect();
    }
  });

  it('rejects non-owner users', async () => {
    const res = await request(app)
      .get('/api/prose-owner/audit-log')
      .set('Authorization', `Bearer ${memberToken}`);
    expect(res.status).toBe(403);
  });

  it('returns owner.* audit entries newest-first with actor names', async () => {
    const res = await request(app)
      .get('/api/prose-owner/audit-log')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(res.status).toBe(200);
    const { entries } = res.body;
    expect(Array.isArray(entries)).toBe(true);
    expect(entries.length).toBeGreaterThanOrEqual(2);
    const messageEntry = entries.find((entry) => entry.eventType === 'owner.workspace.message');
    const planEntry = entries.find((entry) => entry.eventType === 'owner.workspace.plan');
    expect(messageEntry).toBeTruthy();
    expect(planEntry).toBeTruthy();
    // newest first
    expect(new Date(entries[0].createdAt).getTime()).toBeGreaterThanOrEqual(
      new Date(entries[1].createdAt).getTime(),
    );
    expect(messageEntry.actorName).toMatch(/Own/);
    expect(messageEntry.message).toContain('Audit Workspace');
  });

  it('returns workspace-scoped owner.* rows, not just null-org ones', async () => {
    // Regression: real writers stamp organizationId, but the reader filtered
    // organizationId: null — so only code-rotation/maintenance rows appeared.
    const { writeSecurityAudit } = await import('../lib/passwordResets.js');
    const owner = await prisma.user.findUnique({ where: { email: OWNER_EMAIL } });
    await writeSecurityAudit(prisma, {
      actorUserId: owner.id,
      organizationId: workspaceId,
      severity: 'info',
      eventType: 'owner.workspace.plan',
      message: 'Scoped audit visibility probe.',
    });
    const res = await request(app)
      .get('/api/prose-owner/audit-log')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(res.status).toBe(200);
    expect(res.body.entries.some((e) => String(e.message).includes('Scoped audit visibility probe'))).toBe(
      true
    );
  });

  it('honors the limit param', async () => {
    const res = await request(app)
      .get('/api/prose-owner/audit-log?limit=1')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(res.status).toBe(200);
    expect(res.body.entries.length).toBe(1);
  });

  it('owner workspace message writes an audit row', async () => {
    const res = await request(app)
      .post(`/api/prose-owner/workspaces/${workspaceId}/message`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ message: 'Audit test ping' });
    expect(res.status).toBe(200);
    const audit = await prisma.securityAuditLog.findFirst({
      where: { eventType: 'owner.workspace.message', organizationId: workspaceId },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit).toBeTruthy();
    expect(audit.message).toContain('Audit Workspace');
  });

  it('owner code rotate persists an override and writes an audit row', async () => {
    const res = await request(app)
      .post('/api/prose-owner/owner-code/rotate')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({});
    expect(res.status).toBe(200);
    const { code } = res.body;
    expect(typeof code).toBe('string');
    expect(code.length).toBeGreaterThanOrEqual(8);
    const row = await prisma.platformSetting.findUnique({
      where: { key: 'ownerTournamentCode' },
      select: { value: true },
    });
    expect(row?.value).toBe(code);
    const audit = await prisma.securityAuditLog.findFirst({
      where: { eventType: 'owner.code.rotated' },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit).toBeTruthy();
    // cleanup so other suites see no override
    await prisma.platformSetting.deleteMany({ where: { key: 'ownerTournamentCode' } });
    // reset the in-memory memo
    const { loadOwnerCodeOverride } = await import('../lib/security.js');
    await loadOwnerCodeOverride(prisma);
  });

  it('owner code view returns only a masked hint after rotation', async () => {
    const { setOwnerCodeOverride } = await import('../lib/security.js');
    await setOwnerCodeOverride(prisma, 'ROTATETEST');
    const res = await request(app)
      .get('/api/prose-owner/owner-code')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(res.status).toBe(200);
    // API-key semantics: the full code is never returned, only the last 4.
    expect(res.body.code).toBeUndefined();
    expect(res.body.set).toBe(true);
    expect(res.body.hint).toBe('TEST');
    await prisma.platformSetting.deleteMany({ where: { key: 'ownerTournamentCode' } });
    const { loadOwnerCodeOverride } = await import('../lib/security.js');
    await loadOwnerCodeOverride(prisma);
  });
});
