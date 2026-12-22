// Review preferences: include/exclude tags and the difficulty range must
// actually steer the queue. The matcher is pure (unit-tested here) and the
// demo queue consumes the same code, so the two endpoints cannot drift.
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';
import { resetBurstBudget } from '../middleware/rateLimit.js';
import { parseReviewPreferences, matchesReviewPreferences } from '../lib/feedbackFilters.js';

const proxy = (method, path, token, params = {}) => {
  const req = request(app);
  return req[method]('/api/demo/proxy')
    .query({ __demoPath: path, ...params })
    .set('Authorization', `Bearer ${token}`);
};

const problem = (overrides = {}) => ({
  id: 'p1',
  topics: ['algebra'],
  difficulty: '5',
  quality: '5',
  ...overrides,
});

describe('matchesReviewPreferences', () => {
  it('treats an empty include list as "every tag"', () => {
    expect(matchesReviewPreferences(problem(), parseReviewPreferences({}))).toBe(true);
    expect(matchesReviewPreferences(problem({ topics: [] }), parseReviewPreferences({}))).toBe(true);
  });

  it('requires work to carry at least one included tag', () => {
    const prefs = parseReviewPreferences({ topics: 'geometry,number theory' });
    expect(matchesReviewPreferences(problem({ topics: ['geometry'] }), prefs)).toBe(true);
    expect(matchesReviewPreferences(problem({ topics: ['number theory'] }), prefs)).toBe(true);
    expect(matchesReviewPreferences(problem({ topics: ['algebra'] }), prefs)).toBe(false);
    expect(matchesReviewPreferences(problem({ topics: [] }), prefs)).toBe(false);
  });

  it('rejects work carrying any excluded tag', () => {
    const prefs = parseReviewPreferences({ excludeTopics: 'geometry' });
    expect(matchesReviewPreferences(problem({ topics: ['geometry'] }), prefs)).toBe(false);
    expect(matchesReviewPreferences(problem({ topics: ['geometry', 'algebra'] }), prefs)).toBe(false);
    expect(matchesReviewPreferences(problem({ topics: ['algebra'] }), prefs)).toBe(true);
  });

  it('lets exclusion win when a tag is in both lists', () => {
    const prefs = parseReviewPreferences({ topics: 'algebra', excludeTopics: 'algebra' });
    expect(matchesReviewPreferences(problem({ topics: ['algebra'] }), prefs)).toBe(false);
  });

  it('applies the difficulty range inclusively', () => {
    expect(matchesReviewPreferences(problem({ difficulty: '3' }), parseReviewPreferences({ diffMin: '3', diffMax: '7' }))).toBe(true);
    expect(matchesReviewPreferences(problem({ difficulty: '7' }), parseReviewPreferences({ diffMin: '3', diffMax: '7' }))).toBe(true);
    expect(matchesReviewPreferences(problem({ difficulty: '2' }), parseReviewPreferences({ diffMin: '3', diffMax: '7' }))).toBe(false);
    expect(matchesReviewPreferences(problem({ difficulty: '8' }), parseReviewPreferences({ diffMin: '3', diffMax: '7' }))).toBe(false);
    expect(matchesReviewPreferences(problem({ quality: '3', difficulty: undefined }), parseReviewPreferences({ diffMin: '3', diffMax: '7' }))).toBe(true);
  });

  it('parses comma lists defensively', () => {
    const prefs = parseReviewPreferences({ topics: ' algebra ,, geometry ,', diffMin: 'not-a-number' });
    expect(prefs.includeTopics).toEqual(['algebra', 'geometry']);
    expect(prefs.diffMin).toBeNull();
  });

  it('matches tags case-insensitively', () => {
    const prefs = parseReviewPreferences({ topics: 'Geometry, Number Theory' });
    expect(matchesReviewPreferences(problem({ topics: ['geometry'] }), prefs)).toBe(true);
    expect(matchesReviewPreferences(problem({ topics: ['GEOMETRY'] }), prefs)).toBe(true);
    expect(matchesReviewPreferences(problem({ topics: ['number theory'] }), prefs)).toBe(true);

    const excPrefs = parseReviewPreferences({ excludeTopics: 'Geometry' });
    expect(matchesReviewPreferences(problem({ topics: ['geometry'] }), excPrefs)).toBe(false);
    expect(matchesReviewPreferences(problem({ topics: ['GEOMETRY'] }), excPrefs)).toBe(false);
  });

  it('rejects a missing problem instead of throwing', () => {
    expect(matchesReviewPreferences(null, parseReviewPreferences({}))).toBe(false);
  });
});

describe('demo review queue honors preferences', () => {
  let token;

  beforeEach(async () => {
    resetBurstBudget();
    const session = await request(app).post('/api/demo/session').send({});
    token = session.body.token;
  });

  const reviewable = async () => {
    resetBurstBudget();
    const res = await proxy('get', '/feedback/reviewable', token);
    expect(res.status).toBe(200);
    return res.body;
  };

  it('narrows the draw to an included tag', async () => {
    const pool = await reviewable();
    const sample = pool.find((row) => (row.topics || []).length > 0);
    expect(sample).toBeTruthy();
    const topic = sample.topics[0];

    resetBurstBudget();
    const next = await proxy('get', '/feedback/next', token, { topics: topic });
    expect(next.status).toBe(200);
    expect(next.body).toBeTruthy();
    expect(next.body.topics).toContain(topic);
  });

  it('drops work carrying an excluded tag', async () => {
    const pool = await reviewable();
    const sample = pool[0];
    expect(sample).toBeTruthy();
    const blocked = (sample.topics || [])[0];
    if (!blocked) return; // nothing to exclude in this seed — covered by the unit tests

    resetBurstBudget();
    const next = await proxy('get', '/feedback/next', token, { excludeTopics: blocked });
    expect(next.status).toBe(200);
    if (next.body) expect(next.body.topics || []).not.toContain(blocked);
  });

  it('returns nothing when the difficulty range excludes everything', async () => {
    resetBurstBudget();
    const next = await proxy('get', '/feedback/next', token, { diffMin: '11' });
    expect(next.status).toBe(200);
    expect(next.body).toBeNull();
  });

  it('keeps the include/exclude pair coherent', async () => {
    const pool = await reviewable();
    const sample = pool.find((row) => (row.topics || []).length > 0);
    const topic = sample.topics[0];

    resetBurstBudget();
    const next = await proxy('get', '/feedback/next', token, {
      topics: topic,
      excludeTopics: topic,
    });
    expect(next.status).toBe(200);
    // Excluded tags dominate: including a tag and excluding it returns nothing.
    expect(next.body).toBeNull();
  });

  it('honors preferences and exclusions on /feedback/skip', async () => {
    const pool = await reviewable();
    const sample = pool.find((row) => (row.topics || []).length > 0);
    const topic = sample.topics[0];

    resetBurstBudget();
    const skipped = await proxy('get', '/feedback/skip', token, {
      topics: topic,
      exclude: sample.id,
    });
    expect(skipped.status).toBe(200);
    if (skipped.body) {
      expect(skipped.body.id).not.toBe(sample.id);
      expect((skipped.body.topics || []).map((t) => t.toLowerCase())).toContain(topic.toLowerCase());
    }
  });
});
