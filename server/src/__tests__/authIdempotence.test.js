// `authenticate` must do its work once per request.
//
// Every content mount in index.js applies it, and the route files it mounts
// repeat it on each route, so an authenticated request used to run it twice:
// two token verifications, two presence stamps, two membership loads.
//
// The cost is invisible locally, where the token is a locally-signed JWT. In
// production verification is a network call to the Supabase auth server, so the
// duplication bought a second cross-region round trip on every authenticated
// request — and doubled how hard that service could push back on us. The
// presence stamp is the part a test can see: `touchLastActive` issues one
// conditional UPDATE per real invocation.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { app } from '../index.js';
import { resetBurstBudget } from '../middleware/rateLimit.js';

const url = process.env.DATABASE_URL || process.env.DIRECT_URL;
const hasDb = async () => {
  if (!url) return false;
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 2000 });
  try {
    await pool.query('select 1');
    await pool.end();
    return true;
  } catch {
    await pool.end().catch(() => {});
    return false;
  }
};

const dbReady = await hasDb();
const describeDb = dbReady ? describe : describe.skip;

describeDb('authenticate runs once per request', () => {
  let prisma;
  let user;
  let org;
  let token;

  // Counts presence writes for one request. The counter itself is calibrated
  // first, because a counter that double-counts would invent this bug.
  const countPresenceWrites = async (fn) => {
    let writes = 0;
    let calibrating = false;
    const middleware = async (params, next) => {
      if (calibrating && params.model === 'User' && params.action === 'updateMany') writes += 1;
      return next(params);
    };
    prisma.$use(middleware);
    try {
      calibrating = true;
      await prisma.user.updateMany({ where: { id: 'definitely-not-a-user' }, data: {} }).catch(() => {});
      const calibration = writes;
      writes = 0;
      expect(calibration, 'counter is unreliable: 1 updateMany counted as ' + calibration).toBe(1);
      await fn();
      return writes;
    } finally {
      calibrating = false;
    }
  };

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const stamp = Date.now();
    user = await prisma.user.create({
      data: {
        email: `authidem-${stamp}@test.dev`,
        password: 'x',
        firstName: 'Auth',
        lastName: 'Idem',
        initials: 'AI',
        mathExp: '',
        updatedAt: new Date(),
      },
    });
    org = await prisma.organization.create({
      data: { slug: `authidem-${stamp}`, name: 'Auth Idem', shortName: 'AI', updatedAt: new Date() },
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
    token = jwt.sign({ userId: user.id, sessionVersion: user.sessionVersion, exp: Math.floor(Date.now() / 1000) + 3600 }, process.env.JWT_SECRET);
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.exams?.deleteMany?.({ where: { organizationId: org?.id } }).catch(() => {});
    await prisma.organizationMembership.deleteMany({ where: { organizationId: org?.id } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: user?.id } }).catch(() => {});
    await prisma.organization.deleteMany({ where: { id: org?.id } }).catch(() => {});
    await prisma.$disconnect();
  });

  it('stamps presence once, not once per mount and route', async () => {
    resetBurstBudget();
    const writes = await countPresenceWrites(async () => {
      const res = await request(app).get('/api/exams').set('Authorization', `Bearer ${token}`);
      // Either way the request must be handled; a 200 or an empty list both
      // mean the route ran with the identity the middleware resolved.
      expect([200, 403]).toContain(res.status);
    });
    expect(writes).toBe(1);
  });
});
