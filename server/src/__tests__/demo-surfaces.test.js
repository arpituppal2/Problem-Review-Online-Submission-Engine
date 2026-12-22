// Regression: the demo proxy answered some problem-detail and billing paths
// with 404s (comments like/delete, revisions, feedback reply/resolve, billing
// entitlement/portal/upgrade). In demo mode those surfaces surfaced errors
// instead of the coherent in-memory behavior — the founder wants the demo to
// expose everything without failing. These pin the handlers.
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';
import { resetBurstBudget } from '../middleware/rateLimit.js';

const proxy = (method, path, token, body) => {
  const req = request(app);
  return req[method]('/api/demo/proxy')
    .query({ __demoPath: path })
    .set('Authorization', `Bearer ${token}`)
    .send(body);
};

describe('demo detail-page + billing surfaces', () => {
  let token;

  beforeEach(async () => {
    resetBurstBudget();
    const session = await request(app).post('/api/demo/session').send({});
    token = session.body.token;
  });

  it('hides the demo problem key by default and keeps its review thread and author notes private', async () => {
    resetBurstBudget();
    const res = await proxy('get', '/problems/GS-0001', token);
    expect(res.status).toBe(200);
    expect(res.body._canSeeSolution).toBe(false);
    expect(res.body.solutionHidden).toBe(true);
    expect(res.body.answer).toBeUndefined();
    expect(res.body.solution).toBeUndefined();
    // The demo user is the workspace manager: the review thread is auditable.
    expect(res.body.feedbacks).toHaveLength(4);
    expect(res.body.feedbacks.every((row) => row.problemId === 'I-0010')).toBe(true);
    // Each seeded thread is written for its own problem, so the shared
    // "Solved as X" boilerplate is gone; the thread still has to be real prose.
    expect(typeof res.body.feedbacks[0].comment).toBe('string');
    expect(res.body.feedbacks[0].comment.length).toBeGreaterThan(20);
    // Author notes can quote the key and stay private even to a manager.
    expect(res.body.notes).toBeUndefined();
    expect(res.body.sourceNotes).toBeUndefined();
  });

  it('serves only the requested key fold on explicit reveal', async () => {
    resetBurstBudget();
    const answer = await proxy('get', '/problems/GS-0001?reveal=1&field=answer', token);
    expect(answer.status).toBe(200);
    expect(answer.body.answer).toContain('15-10');
    expect(answer.body.solution).toBeUndefined();
    expect(answer.body.solutionHidden).toBe(true);
    expect(answer.body._canSeeSolution).toBe(false);

    const solution = await proxy('get', '/problems/GS-0001?reveal=1&field=solution', token);
    expect(solution.status).toBe(200);
    expect(solution.body.answer).toBeUndefined();
    expect(solution.body.solution).toContain('Let the small radius be');
    expect(solution.body.solutionHidden).toBe(false);
    expect(solution.body._canSeeSolution).toBe(true);
  });

  it('serves problem revisions', async () => {
    resetBurstBudget();
    const res = await proxy('get', '/problems/I-0001/revisions', token);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body[0].version).toBe(1);
    expect(res.body[0].changes?.latex?.new).toBeTruthy();
  });

  it('serves a problem revision diff', async () => {
    resetBurstBudget();
    const res = await proxy('get', '/problems/I-0001/revisions/1/diff', token);
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(1);
    expect(res.body.baseVersion).toBeNull();
    expect(Array.isArray(res.body.fields)).toBe(true);
    expect(res.body.fields.some((field) => field.field === 'latex')).toBe(true);
    expect(res.body.redacted).toEqual([]);
  });

  it('redacts the key from an unsolved demo revision diff', async () => {
    resetBurstBudget();
    const res = await proxy('get', '/problems/GS-0001/revisions/1/diff', token);
    expect(res.status).toBe(200);
    expect(res.body.fields.some((field) => field.field === 'latex')).toBe(true);
    expect(res.body.fields.some((field) => field.field === 'answer' || field.field === 'solution')).toBe(false);
    expect(res.body.redacted).toEqual(expect.arrayContaining(['answer', 'solution']));
    expect(JSON.stringify(res.body.fields)).not.toContain('15-10');
  });

  it('serves problem comment like, edit, and delete as no-ops', async () => {
    resetBurstBudget();
    const like = await proxy('post', '/problems/I-0001/comments/c1/like', token, {});
    expect(like.status).toBe(200);
    expect(like.body.liked).toBe(true);

    const edit = await proxy('put', '/problems/I-0001/comments/c1', token, { body: 'updated' });
    expect(edit.status).toBe(200);
    expect(edit.body.body).toBe('updated');

    const del = await proxy('delete', '/problems/I-0001/comments/c1', token);
    expect(del.status).toBe(200);

    const add = await proxy('post', '/problems/I-0001/comments', token, { body: 'new comment' });
    expect(add.status).toBe(200);
    expect(typeof add.body.id).toBe('string');
  });

  it('serves feedback reply and resolve mutations', async () => {
    resetBurstBudget();
    const reply = await proxy('put', '/feedback/fb1/reply', token, { reply: 'thanks' });
    expect(reply.status).toBe(200);
    expect(reply.body.feedback.id).toBe('fb1');
    expect(reply.body.feedback.comment).toBe('thanks');

    const resolve = await proxy('put', '/feedback/fb1/resolve', token, { comment: 'done' });
    expect(resolve.status).toBe(200);
    expect(resolve.body.feedback.resolved).toBe(true);
  });

  it('serves billing entitlement, portal, and upgrade-checkout', async () => {
    resetBurstBudget();
    const ent = await proxy('get', '/billing/entitlement', token);
    expect(ent.status).toBe(200);
    expect(ent.body.plan.id).toBe('pro');
    expect(ent.body.isDemo).toBe(true);

    const portal = await proxy('post', '/billing/portal', token, {});
    expect(portal.status).toBe(200);
    expect(typeof portal.body.url).toBe('string');

    const upgrade = await proxy('post', '/billing/upgrade-checkout', token, {
      planId: 'max',
      cycle: 'monthly',
    });
    expect(upgrade.status).toBe(200);
    expect(typeof upgrade.body.url).toBe('string');
  });

  it('rejects cancel for the demo workspace with a clear message', async () => {
    resetBurstBudget();
    const res = await proxy('post', '/billing/cancel', token, {});
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/cannot cancel/i);
  });

  it('uploads and clears a workspace logo through branding routes', async () => {
    resetBurstBudget();
    const upload = await proxy('post', '/discussions/attachments', token, {});
    expect(upload.status).toBe(200);
    expect(typeof upload.body.attachment?.key).toBe('string');
    expect(upload.body.attachment.key.length).toBeGreaterThan(0);

    const applied = await proxy('patch', '/organizations/demo-workspace/theme', token, {
      lightTheme: { primaryColor: '#2774AE', accentColor: '#2774AE' },
      logoUrl: upload.body.attachment.key,
    });
    expect(applied.status).toBe(200);
    expect(applied.body.logoUrl).toBe(upload.body.attachment.key);

    const cleared = await proxy('patch', '/organizations/demo-workspace/theme', token, {
      lightTheme: { primaryColor: '#2774AE', accentColor: '#2774AE' },
      logoUrl: '',
    });
    expect(cleared.status).toBe(200);
    expect(cleared.body.logoUrl == null || cleared.body.logoUrl === '').toBe(true);
  });

  it('round-trips the preview payload through import commit', async () => {
    resetBurstBudget();
    const preview = await proxy('post', '/import/preview', token, {
      csv: 'content,topics,answer,solution\n"Demo import smoke",Algebra,4,"Because 4."',
    });
    expect(preview.status).toBe(200);
    expect(preview.body.rows[0].payload.latex).toBe('Demo import smoke');

    const commit = await proxy('post', '/import/commit', token, { rows: preview.body.rows });
    expect(commit.status).toBe(200);
    expect(commit.body.created).toBe(1);
    expect(commit.body.skipped).toBe(0);
  });

  it('previews a CSV file upload in the demo', async () => {
    resetBurstBudget();
    const csv = 'content,topics,answer,solution\n"Demo upload smoke",Algebra,4,"Because 4."';
    const preview = await proxy('post', '/import/preview', token, {
      fileName: 'demo.csv',
      fileBase64: Buffer.from(csv).toString('base64'),
    });
    expect(preview.status).toBe(200);
    expect(preview.body.rows[0].payload.latex).toBe('Demo upload smoke');

    const commit = await proxy('post', '/import/commit', token, { rows: preview.body.rows });
    expect(commit.status).toBe(200);
    expect(commit.body.created).toBe(1);
  });

  it('archives every read notification through the inbox action', async () => {
    resetBurstBudget();
    const before = await proxy('get', '/user/notifications?inbox=true', token);
    expect(before.status).toBe(200);
    const read = before.body.notifications.filter((notification) => notification.isRead);
    expect(read.length).toBeGreaterThan(0);

    const cleared = await proxy('delete', '/user/notifications', token);
    expect(cleared.status).toBe(200);
    expect(cleared.body.deleted).toBe(read.length);

    const after = await proxy('get', '/user/notifications?inbox=true', token);
    expect(after.body.notifications.filter((notification) => notification.isRead)).toHaveLength(0);
    expect(after.body.archiveCount).toBe(before.body.archiveCount + read.length);
  });

  it('runs a demo test-solve from start to submit', async () => {
    resetBurstBudget();
    const wrong = await proxy('post', '/testsolve/start', token, {
      examId: 'exam-1',
      password: 'wrong',
      solverName: 'QA Solver',
    });
    expect(wrong.status).toBe(401);

    const started = await proxy('post', '/testsolve/start', token, {
      examId: 'exam-1',
      password: 'demo',
      solverName: 'QA Solver',
    });
    expect(started.status).toBe(200);
    expect(started.body.sessionId).toBeTruthy();
    expect(started.body.problems.length).toBe(6);
    expect(started.body.problems[0].latex).toBeTruthy();

    const resumed = await proxy('get', `/testsolve/session/${started.body.sessionId}`, token);
    expect(resumed.status).toBe(200);
    expect(resumed.body.problems.length).toBe(6);

    const submitted = await proxy('post', `/testsolve/session/${started.body.sessionId}/submit`, token, {
      responses: [{ problemId: started.body.problems[0].problemId, answer: '42', workArea: 'QA work' }],
      overall: { generalComments: 'QA', finalRating: 'needs_work' },
    });
    expect(submitted.status).toBe(200);
    expect(submitted.body.ok).toBe(true);
  });
});
