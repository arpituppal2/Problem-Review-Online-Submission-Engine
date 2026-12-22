// T6/T9 — import route integration (DB-backed).
//
// Preview returns a per-row report without writing; commit creates only the
// valid rows, scoped to the authenticated org.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';

const CSV = 'content,topics,quality\nFind x,Algebra,5\n=1+1,Algebra,5\nAnother,Geometry,4\n';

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

describeDb('import routes vs live DB', () => {
  let prisma;
  let org;
  let token;

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const { sign } = await import('jsonwebtoken');
    org = await prisma.organization.create({
      data: { slug: `import-${Date.now()}`, name: 'Import Test', shortName: 'IT', updatedAt: new Date() },
    });
    const user = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `import-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'Im',
        lastName: 'Port',
        initials: 'IP',
        mathExp: '',
        updatedAt: new Date(),
      },
    });
    await prisma.organizationMembership.create({
      data: {
        userId: user.id,
        organizationId: org.id,
        role: 'prose_manager',
        status: 'approved',
        updatedAt: new Date(),
      },
    });
    await prisma.user.update({ where: { id: user.id }, data: { activeOrganizationId: org.id } });
    token = sign(
      { userId: user.id, sessionVersion: user.sessionVersion, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );
    global.__importToken = token;
  }, 30000);

  afterAll(async () => {
    if (org) await prisma.organization.delete({ where: { id: org.id } }).catch(() => {});
    await prisma?.$disconnect();
  });

  it('preview returns a per-row report without writing', async () => {
    const res = await request(app)
      .post('/api/import/preview')
      .set('authorization', `Bearer ${global.__importToken}`)
      .send({ csv: CSV });
    expect(res.status).toBe(200);
    expect(res.body.validCount).toBe(2); // row 2 is formula-injection, rejected
    expect(res.body.errorCount).toBe(1);
    expect(res.body.rows).toHaveLength(3);
    expect(res.body.rows[1].valid).toBe(false);
    expect(res.body.rows[1].errors.some((e) => e.includes('formula character'))).toBe(true);
  });

  it('commit creates only the valid rows, scoped to the org', async () => {
    const res = await request(app)
      .post('/api/import/commit')
      .set('authorization', `Bearer ${global.__importToken}`)
      .send({ csv: CSV });
    expect(res.status).toBe(200);
    expect(res.body.created).toBe(2);
    expect(res.body.skipped).toBe(1);

    const count = await prisma.problem.count({ where: { organizationId: org.id } });
    expect(count).toBe(2);
  });

  it('rejects a non-admin member', async () => {
    const member = await prisma.user.create({
      data: {
        emailVerifiedAt: new Date(),
        email: `import-m-${Date.now()}@test.dev`,
        password: 'x',
        firstName: 'Im',
        lastName: 'Member',
        initials: 'IM',
        mathExp: '',
        updatedAt: new Date(),
      },
    });
    await prisma.organizationMembership.create({
      data: {
        userId: member.id,
        organizationId: org.id,
        role: 'contributor',
        status: 'approved',
        updatedAt: new Date(),
      },
    });
    await prisma.user.update({ where: { id: member.id }, data: { activeOrganizationId: org.id } });
    const { sign } = await import('jsonwebtoken');
    const memberToken = sign(
      { userId: member.id, sessionVersion: member.sessionVersion, exp: Math.floor(Date.now() / 1000) + 3600 },
      process.env.JWT_SECRET || 'test-secret'
    );
    const res = await request(app)
      .post('/api/import/commit')
      .set('authorization', `Bearer ${memberToken}`)
      .send({ csv: CSV });
    expect(res.status).toBe(403);
  });
});
