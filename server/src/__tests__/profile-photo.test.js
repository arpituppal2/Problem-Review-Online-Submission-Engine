// Profile photos: the payload validator is pure, and the demo backend must
// round-trip an upload (PUT /user/profile → /auth/me and /user/:id) with no DB
// and no object store.
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';
import { resetBurstBudget } from '../middleware/rateLimit.js';
import { normalizeProfilePhoto, PROFILE_PHOTO_MAX_CHARS } from '../lib/profilePhoto.js';

const proxy = (method, path, token, body) => {
  const req = request(app);
  return req[method]('/api/demo/proxy')
    .query({ __demoPath: path })
    .set('Authorization', `Bearer ${token}`)
    .send(body);
};

// 1×1 transparent PNG.
const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('normalizeProfilePhoto', () => {
  it('passes a valid image data URL through unchanged', () => {
    expect(normalizeProfilePhoto(PIXEL)).toEqual({ value: PIXEL });
  });

  it('treats undefined as untouched and null/empty as removal', () => {
    expect(normalizeProfilePhoto(undefined)).toEqual({ value: undefined });
    expect(normalizeProfilePhoto(null)).toEqual({ value: null });
    expect(normalizeProfilePhoto('')).toEqual({ value: null });
  });

  it('rejects remote URLs and non-image data URLs', () => {
    expect(normalizeProfilePhoto('https://example.com/me.png').error).toBeTruthy();
    expect(normalizeProfilePhoto('data:text/html;base64,PHNjcmlwdD4=').error).toBeTruthy();
    expect(normalizeProfilePhoto('data:image/svg+xml;base64,PHN2Zz4=').error).toBeTruthy();
  });

  it('rejects photos over the size ceiling', () => {
    const huge = `data:image/jpeg;base64,${'A'.repeat(PROFILE_PHOTO_MAX_CHARS)}`;
    expect(normalizeProfilePhoto(huge).error).toBeTruthy();
  });
});

describe('demo profile photo', () => {
  let token;

  beforeEach(async () => {
    resetBurstBudget();
    const session = await request(app).post('/api/demo/session').send({});
    token = session.body.token;
  });

  it('round-trips an uploaded photo through the demo user', async () => {
    resetBurstBudget();
    const put = await proxy('put', '/user/profile', token, { photoUrl: PIXEL });
    expect(put.status).toBe(200);

    resetBurstBudget();
    const me = await proxy('get', '/auth/me', token);
    expect(me.body.user.photoUrl).toBe(PIXEL);

    resetBurstBudget();
    const profile = await proxy('get', '/user/demo-user', token);
    expect(profile.body.photoUrl).toBe(PIXEL);
  });

  it('removes the photo when photoUrl is null', async () => {
    resetBurstBudget();
    await proxy('put', '/user/profile', token, { photoUrl: PIXEL });
    resetBurstBudget();
    await proxy('put', '/user/profile', token, { photoUrl: null });

    resetBurstBudget();
    const me = await proxy('get', '/auth/me', token);
    expect(me.body.user.photoUrl).toBeNull();
  });

  it('rejects a non-image payload with the validator message', async () => {
    resetBurstBudget();
    const res = await proxy('put', '/user/profile', token, {
      photoUrl: 'https://example.com/me.png',
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/PNG, JPEG, or WebP/);
  });
});
