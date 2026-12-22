import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import pg from 'pg';
import jwt from 'jsonwebtoken';

const url = process.env.DATABASE_URL || process.env.DIRECT_URL;
const hasDb = async () => {
  if (!url) return false;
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

describeDb('Saved Views live DB lifecycle & tenant isolation', () => {
  let app;
  let prisma;
  let orgA;
  let orgB;
  let userA;
  let userB;
  let tokenA;
  let tokenB;

  beforeAll(async () => {
    ({ app } = await import('../index.js'));
    ({ default: prisma } = await import('../lib/db.js'));

    const now = Date.now();
    orgA = await prisma.organization.create({
      data: {
        slug: `sv-org-a-${now}`,
        name: 'Saved View Org A',
        shortName: 'SVA',
        updatedAt: new Date(),
      },
    });

    orgB = await prisma.organization.create({
      data: {
        slug: `sv-org-b-${now}`,
        name: 'Saved View Org B',
        shortName: 'SVB',
        updatedAt: new Date(),
      },
    });

    userA = await prisma.user.create({
      data: {
        email: `sv-user-a-${now}@test.com`,
        password: 'password123',
        firstName: 'Alice',
        lastName: 'Author',
        initials: 'AA',
        mathExp: '',
        emailVerifiedAt: new Date(),
        activeOrganizationId: orgA.id,
        updatedAt: new Date(),
      },
    });

    userB = await prisma.user.create({
      data: {
        email: `sv-user-b-${now}@test.com`,
        password: 'password123',
        firstName: 'Bob',
        lastName: 'Builder',
        initials: 'BB',
        mathExp: '',
        emailVerifiedAt: new Date(),
        activeOrganizationId: orgB.id,
        updatedAt: new Date(),
      },
    });

    await prisma.organizationMembership.create({
      data: {
        userId: userA.id,
        organizationId: orgA.id,
        role: 'prose_manager',
        status: 'approved',
        updatedAt: new Date(),
      },
    });

    await prisma.organizationMembership.create({
      data: {
        userId: userB.id,
        organizationId: orgB.id,
        role: 'prose_manager',
        status: 'approved',
        updatedAt: new Date(),
      },
    });

    const jwtSecret = process.env.JWT_SECRET || 'test-secret';
    tokenA = jwt.sign(
      { userId: userA.id, sessionVersion: userA.sessionVersion, exp: Math.floor(Date.now() / 1000) + 3600 },
      jwtSecret
    );
    tokenB = jwt.sign(
      { userId: userB.id, sessionVersion: userB.sessionVersion, exp: Math.floor(Date.now() / 1000) + 3600 },
      jwtSecret
    );
  }, 30000);

  afterAll(async () => {
    if (prisma) {
      if (orgA?.id || orgB?.id) {
        await prisma.savedView.deleteMany({
          where: { organizationId: { in: [orgA.id, orgB.id] } },
        }).catch(() => {});
        await prisma.organizationMembership.deleteMany({
          where: { organizationId: { in: [orgA.id, orgB.id] } },
        }).catch(() => {});
        await prisma.organization.deleteMany({
          where: { id: { in: [orgA.id, orgB.id] } },
        }).catch(() => {});
      }
      if (userA?.id || userB?.id) {
        await prisma.user.deleteMany({
          where: { id: { in: [userA.id, userB.id] } },
        }).catch(() => {});
      }
      await prisma.$disconnect();
    }
  });

  it('performs full CRUD lifecycle and verifies persistence after reload', async () => {
    // 1. Create a saved view in Org A
    const createRes = await request(app)
      .post('/api/views')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'Geometry Starters',
        surface: 'inventory',
        filters: { search: 'triangle', difficulty: [1, 3] },
        isShared: false,
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.id).toBeDefined();
    const createdId = createRes.body.id;
    expect(createRes.body.name).toBe('Geometry Starters');
    expect(createRes.body.filters).toEqual({ search: 'triangle', difficulty: [1, 3] });
    expect(createRes.body.isOwner).toBe(true);

    // 2. Fetch views (simulating reload / page mount)
    const getRes = await request(app)
      .get('/api/views')
      .set('Authorization', `Bearer ${tokenA}`);

    expect(getRes.status).toBe(200);
    expect(getRes.body.views).toBeInstanceOf(Array);
    const persisted = getRes.body.views.find((v) => v.id === createdId);
    expect(persisted).toBeDefined();
    expect(persisted.name).toBe('Geometry Starters');
    expect(persisted.filters).toEqual({ search: 'triangle', difficulty: [1, 3] });
    expect(persisted.isOwner).toBe(true);

    // 3. Update view via PATCH
    const patchRes = await request(app)
      .patch(`/api/views/${createdId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'Advanced Geometry',
        filters: { search: 'hyperbolic', difficulty: [4, 5] },
      });

    expect(patchRes.status).toBe(200);
    expect(patchRes.body.name).toBe('Advanced Geometry');
    expect(patchRes.body.filters).toEqual({ search: 'hyperbolic', difficulty: [4, 5] });

    // 4. Verify tenant isolation: User B in Org B cannot see Org A's saved view
    const getBRes = await request(app)
      .get('/api/views')
      .set('Authorization', `Bearer ${tokenB}`);

    expect(getBRes.status).toBe(200);
    expect(getBRes.body.views.some((v) => v.id === createdId)).toBe(false);

    // 5. User B cannot modify Org A's view
    const patchBRes = await request(app)
      .patch(`/api/views/${createdId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ name: 'Hacked View' });

    expect([403, 404]).toContain(patchBRes.status);

    // 6. Delete view
    const deleteRes = await request(app)
      .delete(`/api/views/${createdId}`)
      .set('Authorization', `Bearer ${tokenA}`);

    expect(deleteRes.status).toBe(200);

    // 7. Re-fetch to confirm deletion persists
    const getAfterDelete = await request(app)
      .get('/api/views')
      .set('Authorization', `Bearer ${tokenA}`);

    expect(getAfterDelete.status).toBe(200);
    expect(getAfterDelete.body.views.some((v) => v.id === createdId)).toBe(false);
  });
});
