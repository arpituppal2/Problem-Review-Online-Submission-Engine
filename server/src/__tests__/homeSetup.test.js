import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const { db, state } = vi.hoisted(() => ({
  db: {
    organizationMembership: { findUnique: vi.fn(), count: vi.fn() },
    workspaceInvite: { count: vi.fn() },
    user: { findUnique: vi.fn() },
  },
  state: { org: null, manager: true },
}));
vi.mock('../lib/db.js', () => ({ default: db }));
vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, _res, next) => { req.userId = 'manager'; next(); },
}));
vi.mock('../lib/organization.js', () => ({
  getCurrentOrganization: async () => state.org,
  canManageWorkspace: () => state.manager,
}));

const { default: router } = await import('../routes/home.js');
const app = express().use(express.json()).use('/home', router);

beforeEach(() => {
  vi.clearAllMocks();
  state.manager = true;
  state.org = {
    id: 'org-1', name: 'LAMT', createdAt: new Date(),
    topics: ['Algebra'], problemIdPolicy: 'initials_sequence', problemIdPrefix: 'P',
    minimumAcceptedProblems: 0, settings: {},
  };
  db.organizationMembership.findUnique.mockResolvedValue({ role: 'prose_manager', status: 'approved' });
  db.organizationMembership.count.mockResolvedValue(1);
  db.workspaceInvite.count.mockResolvedValue(0);
  db.user.findUnique.mockResolvedValue({ preferences: {} });
});

describe('GET /api/home setup checklist', () => {
  it('computes setup rows from workspace state for a manager of a new workspace', async () => {
    const res = await request(app).get('/home');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.setup.visible).toBe(true);
    const byKey = Object.fromEntries(res.body.setup.items.map((item) => [item.key, item]));
    expect(byKey.inviteTeam).toMatchObject({ done: false, href: '/onboarding/invite' });
    expect(byKey.topics.done).toBe(true);
    expect(byKey.problemCode.done).toBe(false);
    expect(byKey.reviewRules.done).toBe(false);
    expect(byKey.discord.done).toBe(false);
  });

  it('marks invite done after a teammate or a pending invite exists', async () => {
    db.organizationMembership.count.mockResolvedValue(2);
    const res = await request(app).get('/home');
    expect(res.body.setup.items.find((item) => item.key === 'inviteTeam').done).toBe(true);
  });

  it('honors the persisted Hide preference', async () => {
    db.user.findUnique.mockResolvedValue({ preferences: { setupHidden: true } });
    const res = await request(app).get('/home');
    expect(res.body.setup.visible).toBe(false);
    expect(res.body.setup.hidden).toBe(true);
  });

  it('does not expose setup to a non-manager', async () => {
    state.manager = false;
    const res = await request(app).get('/home');
    expect(res.status).toBe(200);
    expect(res.body.setup.visible).toBe(false);
  });

  it('returns 500 instead of an empty successful payload when the read fails', async () => {
    db.organizationMembership.count.mockRejectedValue(new Error('database unavailable'));
    const res = await request(app).get('/home');
    expect(res.status).toBe(500);
    expect(res.body.setup).toBeUndefined();
  });
});
