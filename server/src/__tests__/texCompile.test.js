// Tests for the folded-in LaTeX compile route (server/src/routes/texCompile.js).
// The actual compile depends on the `tectonic` binary, which is present in the
// production Docker image but may be absent in a bare `npm test` run — so the
// "real compile" case asserts a graceful 200-or-500 rather than a crash.
import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { app } from '../index.js';
import { compileRateLimiter } from '../middleware/rateLimit.js';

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

// A live app session must carry the account's session generation (the server
// always mints one), so these fixtures sign with the row they actually created.
const authFor = (account) => ({
  Authorization: `Bearer ${jwt.sign(
    { userId: account.id, sessionVersion: account.sessionVersion },
    process.env.JWT_SECRET || 'test-secret'
  )}`,
});

describeDb('TeX compile route', () => {
  let owner;
  let stranger;
  let org;
  let otherOrg;

  beforeAll(async () => {
    const { default: prisma } = await import('../lib/db.js');
    const testUser = (id, email) => ({
      id,
      email,
      password: 'x',
      firstName: 'C',
      lastName: 'T',
      initials: 'CT',
      mathExp: 'test',
      // Workspace content is gated on a verified mailbox.
      emailVerifiedAt: new Date(),
    });
    owner = await prisma.user.upsert({
      where: { id: 'compile-review-user' },
      update: {},
      create: testUser('compile-review-user', 'compile-review-owner@pdf.test'),
    });
    stranger = await prisma.user.upsert({
      where: { id: 'compile-review-stranger' },
      update: {},
      create: testUser('compile-review-stranger', 'compile-review-stranger@pdf.test'),
    });
    // The compile/pdf routes sit behind requireWorkspaceAccess('exams'), which
    // needs an approved membership in the session's active organization.
    org = await prisma.organization.upsert({
      where: { slug: 'compile-review-org' },
      update: {},
      create: {
        slug: 'compile-review-org',
        name: 'Compile Review',
        shortName: 'CR',
        updatedAt: new Date(),
      },
    });
    // The stranger sits in a DIFFERENT workspace: an artifact is readable by
    // its owner's workspace, so "another user" has to mean another team.
    otherOrg = await prisma.organization.upsert({
      where: { slug: 'compile-review-other-org' },
      update: {},
      create: {
        slug: 'compile-review-other-org',
        name: 'Compile Review Other',
        shortName: 'CRO',
        updatedAt: new Date(),
      },
    });
    for (const [account, workspace] of [
      [owner, org],
      [stranger, otherOrg],
    ]) {
      await prisma.organizationMembership.upsert({
        where: { userId_organizationId: { userId: account.id, organizationId: workspace.id } },
        update: { status: 'approved', role: 'prose_manager' },
        create: {
          userId: account.id,
          organizationId: workspace.id,
          role: 'prose_manager',
          status: 'approved',
          updatedAt: new Date(),
        },
      });
      await prisma.user.update({
        where: { id: account.id },
        data: { activeOrganizationId: workspace.id },
      });
    }
  }, 30000);

  afterAll(async () => {
    const { default: prisma } = await import('../lib/db.js');
    await prisma.organizationMembership
      .deleteMany({ where: { user: { id: { in: ['compile-review-user', 'compile-review-stranger'] } } } })
      .catch(() => {});
    await prisma.organization
      .deleteMany({ where: { slug: { in: ['compile-review-org', 'compile-review-other-org'] } } })
      .catch(() => {});
    await prisma.user
      .deleteMany({ where: { id: { in: ['compile-review-user', 'compile-review-stranger'] } } })
      .catch(() => {});
  });

  it('requires authentication before starting a compile', async () => {
    const res = await request(app).post('/api/compile').send({ latex: 'x' });
    expect(res.status).toBe(401);
  });

  it('returns 400 when the latex field is missing or empty', async () => {
    const missing = await request(app).post('/api/compile').set(authFor(owner)).send({});
    expect(missing.status).toBe(400);
    expect(missing.body.error).toContain('latex');

    const empty = await request(app).post('/api/compile').set(authFor(owner)).send({ latex: '   ' });
    expect(empty.status).toBe(400);
  });

  it('returns 400 when latex is not a string', async () => {
    const res = await request(app).post('/api/compile').set(authFor(owner)).send({ latex: 12345 });
    expect(res.status).toBe(400);
  });

  it('rejects documents over the 4 MB cap with 413', async () => {
    const res = await request(app)
      .post('/api/compile')
      .set(authFor(owner))
      .send({ latex: 'x'.repeat(4 * 1024 * 1024 + 1) });
    expect(res.status).toBe(413);
  });

  it('compiles a valid document (200) or fails gracefully without tectonic (503/500)', async () => {
    const res = await request(app)
      .post('/api/compile')
      .set(authFor(owner))
      .send({ latex: '\\documentclass{article}\\begin{document}hi\\end{document}' });
    expect([200, 500, 503]).toContain(res.status);
    if (res.status === 200) {
      expect(res.body.url).toMatch(/\/api\/pdf\/[0-9a-f]+$/);
    } else if (res.status === 503) {
      expect(res.body.error?.code).toBe('TECTONIC_MISSING');
      expect(res.body.error?.message).toBeTruthy();
    } else {
      // Non-ENOENT start failure or compile error — string error fallback.
      expect(res.body.error).toBeTruthy();
    }
  });

  it('serves an identical source from the content cache with the same URL', async () => {
    const latex = '\\documentclass{article}\\begin{document}cache-proof-wp12\\end{document}';
    const first = await request(app).post('/api/compile').set(authFor(owner)).send({ latex });
    if (first.status !== 200) return; // No tectonic in this environment.
    const second = await request(app).post('/api/compile').set(authFor(owner)).send({ latex });
    expect(second.status).toBe(200);
    expect(second.body.cached).toBe(true);
    // The URL host carries the request's ephemeral port under supertest; the
    // artifact id is what a cache hit must reuse.
    const pdfId = (url) => String(url || '').split('/api/pdf/')[1];
    expect(pdfId(first.body.url)).toBeTruthy();
    expect(pdfId(second.body.url)).toBe(pdfId(first.body.url));
  });

  // Note: sends empty bodies ({}) which will 400 on the validation check — this is intentional.
  // The rate limiter fires AFTER authentication but BEFORE body validation, so we test it by
  // counting 400 responses (not 401/403), and expect a 429 on the 11th request.
  it('rate-limits compile attempts per client IP', async () => {
    const ip = '203.0.113.99';
    compileRateLimiter.resetKey(ip);
    const responses = [];
    for (let i = 0; i < 11; i += 1) {
      responses.push(
        await request(app)
          .post('/api/compile')
          .set({ ...authFor(owner), 'X-Forwarded-For': ip })
          .send({})
      );
    }
    expect(responses.slice(0, 10).every((response) => response.status === 400)).toBe(true);
    expect(responses[10].status).toBe(429);
    compileRateLimiter.resetKey(ip);
  });

  it('requires authentication before serving a pdf', async () => {
    const unauthenticated = await request(app).get('/api/pdf/does-not-exist');
    expect(unauthenticated.status).toBe(401);

    const authenticated = await request(app).get('/api/pdf/does-not-exist').set(authFor(owner));
    expect(authenticated.status).toBe(404);
  });

  // The registry is the CompiledPdf table, not process memory: a link minted
  // by one process must serve from another (replica safety, deploy survival).
  // Seeded directly here because the compile itself needs the tectonic binary.
  it('serves a persisted pdf to its owner and 404s other users', async () => {
    const { default: prisma } = await import('../lib/db.js');
    const id = crypto.randomBytes(16).toString('hex');
    const bytes = Buffer.from('%PDF-1.4 test-bytes');
    await prisma.compiledPdf.create({
      data: {
        id,
        ownerId: owner.id,
        // Artifacts are readable by the workspace they were compiled in, so the
        // fixture has to belong to the caller's active organization.
        organizationId: org.id,
        data: bytes,
        sizeBytes: bytes.byteLength,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    try {
      const ownerRes = await request(app).get(`/api/pdf/${id}`).set(authFor(owner));
      expect(ownerRes.status).toBe(200);
      expect(ownerRes.headers['content-type']).toContain('application/pdf');
      expect(ownerRes.body).toBeTruthy();

      const strangerRes = await request(app).get(`/api/pdf/${id}`).set(authFor(stranger));
      expect(strangerRes.status).toBe(404);
    } finally {
      await prisma.compiledPdf.delete({ where: { id } }).catch(() => {});
    }
  });
});
