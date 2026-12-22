import { describe, it, expect, afterEach } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';

describe('Discord Inbound Integration & Form-Tax Elimination', () => {
  const originalEnv = process.env.DISCORD_WEBHOOK_SECRET;

  afterEach(() => {
    if (originalEnv) {
      process.env.DISCORD_WEBHOOK_SECRET = originalEnv;
    } else {
      delete process.env.DISCORD_WEBHOOK_SECRET;
    }
  });

  it('rejects inbound discord webhook with missing text', async () => {
    const res = await request(app)
      .post('/api/integrations/discord/inbound')
      .send({ tournamentCode: 'LAMT-TEST' });

    expect(res.status).toBe(400);
    expect(res.body.error?.code).toBe('TEXT_REQUIRED');
  });

  it('rejects inbound discord webhook with missing tournamentCode', async () => {
    const res = await request(app)
      .post('/api/integrations/discord/inbound')
      .send({ text: '\\sum_{n=1}^m n^3 = (\\sum n)^2' });

    expect(res.status).toBe(400);
    expect(res.body.error?.code).toBe('TOURNAMENT_CODE_REQUIRED');
  });

  it('rejects inbound discord webhook with invalid secret when secret is configured', async () => {
    process.env.DISCORD_WEBHOOK_SECRET = 'super-secret-discord-key';

    const res = await request(app)
      .post('/api/integrations/discord/inbound')
      .send({
        text: 'Let G be a bipartite graph...',
        tournamentCode: 'LAMT-TEST',
        secret: 'wrong-secret',
      });

    expect(res.status).toBe(401);
    expect(res.body.error?.code).toBe('INVALID_SECRET');
  });
});
