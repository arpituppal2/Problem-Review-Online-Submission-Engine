import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const state = vi.hoisted(() => ({
  user: null,
  update: vi.fn(),
}));

vi.mock('../lib/db.js', () => ({
  default: {
    user: {
      findUnique: vi.fn(async () => state.user),
      update: state.update,
    },
  },
  privilegedDb: {},
}));

vi.mock('../middleware/auth.js', () => ({
  authenticate: (req, res, next) => {
    const header = String(req.headers.authorization || '');
    if (!header.startsWith('Bearer ')) {
      return res.status(401).json({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication required' } });
    }
    req.userId = header.slice('Bearer '.length);
    next();
  },
}));

import { mintDiscordGoToken } from '../lib/discordLinks.js';
import router from '../routes/integrations.js';

const app = express().use(express.json()).use('/api/integrations', router);
const tokenFor = (path = '/feedback/AP-0002', org = 'org-lamt') =>
  mintDiscordGoToken({
    organizationId: org,
    organizationName: 'Los Angeles Math Tournament',
    path,
  });

describe('GET /api/integrations/discord/go', () => {
  beforeEach(() => {
    state.user = null;
    state.update.mockReset();
  });

  it('requires sign-in before resolving a link', async () => {
    const res = await request(app).get(`/api/integrations/discord/go?token=${encodeURIComponent(tokenFor())}`);
    expect(res.status).toBe(401);
    expect(res.body.error?.code).toBe('AUTHENTICATION_REQUIRED');
  });

  it('rejects invalid and tampered tokens', async () => {
    const res = await request(app)
      .get('/api/integrations/discord/go?token=not-a-real-token')
      .set('authorization', 'Bearer user-1');
    expect(res.status).toBe(400);
    expect(res.body.error?.code).toBe('DISCORD_LINK_INVALID');
  });

  it('returns an organization mismatch error for an account from another workspace', async () => {
    state.user = {
      id: 'user-other',
      activeOrganizationId: 'org-other',
      organizationMemberships: [],
    };
    const res = await request(app)
      .get(`/api/integrations/discord/go?token=${encodeURIComponent(tokenFor('/problem/AP-0002'))}`)
      .set('authorization', 'Bearer user-other');

    expect(res.status).toBe(403);
    expect(res.body.error?.code).toBe('ORGANIZATION_MISMATCH');
    expect(res.body.error?.message).toContain('Los Angeles Math Tournament');
    expect(res.body.error?.details?.organizationName).toBe('Los Angeles Math Tournament');
    expect(state.update).not.toHaveBeenCalled();
  });

  it('rejects a pending membership in the linked workspace', async () => {
    state.user = {
      id: 'user-pending',
      activeOrganizationId: 'org-other',
      organizationMemberships: [
        { status: 'pending', role: 'contributor', organization: { id: 'org-lamt', name: 'Los Angeles Math Tournament' } },
      ],
    };
    const res = await request(app)
      .get(`/api/integrations/discord/go?token=${encodeURIComponent(tokenFor())}`)
      .set('authorization', 'Bearer user-pending');

    expect(res.status).toBe(403);
    expect(res.body.error?.code).toBe('ORGANIZATION_MISMATCH');
  });

  it('switches the active workspace and returns the target path for an approved member', async () => {
    state.user = {
      id: 'user-member',
      activeOrganizationId: 'org-other',
      organizationMemberships: [
        {
          status: 'approved',
          role: 'reviewer',
          organization: { id: 'org-lamt', name: 'Los Angeles Math Tournament' },
        },
      ],
    };
    const res = await request(app)
      .get(`/api/integrations/discord/go?token=${encodeURIComponent(tokenFor('/feedback/AP-0002'))}`)
      .set('authorization', 'Bearer user-member');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      ok: true,
      organization: { id: 'org-lamt', name: 'Los Angeles Math Tournament' },
      path: '/feedback/AP-0002',
    });
    expect(state.update).toHaveBeenCalledWith({
      where: { id: 'user-member' },
      data: { activeOrganizationId: 'org-lamt' },
    });
  });

  it('does not rewrite the active workspace when it already matches', async () => {
    state.user = {
      id: 'user-member',
      activeOrganizationId: 'org-lamt',
      organizationMemberships: [
        {
          status: 'approved',
          role: 'reviewer',
          organization: { id: 'org-lamt', name: 'Los Angeles Math Tournament' },
        },
      ],
    };
    const res = await request(app)
      .get(`/api/integrations/discord/go?token=${encodeURIComponent(tokenFor('/problem/AP-0002'))}`)
      .set('authorization', 'Bearer user-member');

    expect(res.status).toBe(200);
    expect(res.body.path).toBe('/problem/AP-0002');
    expect(state.update).not.toHaveBeenCalled();
  });
});
