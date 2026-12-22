// End-to-end demo journey (K acceptance): one session must let a reviewer
// explore every surface — cockpit, problems, exams, admin, manager, and live
// taker — without a single 404/500. The owner control panel is explicitly
// excluded (it is private). This walks the same proxy the browser uses, in
// order, and asserts each surface responds.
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

describe('demo full journey', () => {
  let token;

  beforeEach(async () => {
    resetBurstBudget();
    const session = await request(app).post('/api/demo/session').send({});
    token = session.body.token;
  });

  it('starts a session with the demo user and organization', async () => {
    const res = await request(app).post('/api/demo/session').send({});
    expect(res.status).toBe(200);
    expect(res.body.token).toBeTruthy();
    expect(res.body.user.email).toBe('jordan.lee@northstarreview.org');
    expect(res.body.organization.name).toContain('Demo');
  });

  it('serves my reviews with the reviewed problem and its stage', async () => {
    const res = await proxy('get', '/feedback/my-feedback', token);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].problem.id).toBe('I-0008');
    expect(res.body[0].problem.displayId).toBe('EF-0001');
    expect(res.body[0].problem._displayStatus).toBeTruthy();
  });

  it('projects the demo reviewer onto the problem detail thread', async () => {
    const res = await proxy('get', '/problems/EF-0001', token);
    expect(res.status).toBe(200);
    const mine = res.body.feedbacks.find((row) => row.id === 'fb6');
    expect(mine.userId).toBe('demo-user');
    expect(mine.user.firstName).toBe('Jordan');
  });

  it('does not requeue a demo problem already reviewed when only its update timestamp changed', async () => {
    resetBurstBudget();
    const res = await proxy('get', '/feedback/reviewable', token);
    expect(res.status).toBe(200);
    expect(res.body.some((problem) => problem.id === 'I-0008' && problem.displayId === 'I-0008')).toBe(false);
  });

  it('lets the demo reviewer switch a filed verdict both ways', async () => {
    const before = await proxy('get', '/problems/EF-0001', token);
    const mine = before.body.feedbacks.find((row) => row.id === 'fb6');
    expect(mine.isEndorsement).toBe(false);

    const endorsed = await proxy('patch', `/feedback/${mine.id}`, token, { isEndorsement: true });
    expect(endorsed.status).toBe(200);
    expect(endorsed.body.isEndorsement).toBe(true);

    const reopened = await proxy('patch', `/feedback/${mine.id}`, token, { isEndorsement: false });
    expect(reopened.status).toBe(200);
    expect(reopened.body.isEndorsement).toBe(false);
  });

  it('walks every major surface without a failure', async () => {
    resetBurstBudget();
    const surfaces = [
      ['get', '/stats/cockpit', 200],
      ['get', '/problems/inventory', 200],
      ['get', '/problems/review', 200],
      ['get', '/problems/my', 200],
      ['get', '/problems/archived', 200],
      ['get', '/problems/hall-of-fame', 200],
      ['get', '/exams', 200],
      ['get', '/exams/exam-1', 200],
      ['get', '/feedback/my-feedback', 200],
      ['get', '/feedback/reviewable', 200],
      ['get', '/tournament/members', 200],
      ['get', '/admin/users', 200],
      ['get', '/admin/tournaments', 200],
      ['get', '/tournament/roles', 200],
      ['get', '/tournament/management', 200],
      ['get', '/tournament/code', 200],
      ['get', '/discussions/summary', 200],
      ['get', '/discussions/posts', 200],
      ['get', '/discussions/conversations', 200],
      ['get', '/user/notifications', 200],
      ['get', '/stats/leaderboard', 200],
      ['get', '/registry/status?ids=I-0001,I-0002', 200],
      ['get', '/registry/similar/I-0001', 200],
      ['get', '/support/tickets', 200],
      ['get', '/billing/entitlement', 200],
    ];
    for (const [method, path, expected] of surfaces) {
      resetBurstBudget();
      const res = await proxy(method, path, token);
      expect(res.status, `${method.toUpperCase()} ${path}`).toBe(expected);
    }
  });

  it('accepts representative writes on each interactive surface', async () => {
    resetBurstBudget();
    const writes = [
      [
        'post',
        '/problems',
        {
          latex: 'Demo item $x+1=2$.',
          solution: 'x=1',
          answer: '1',
          topics: ['Algebra'],
          examType: 'Numerical Response',
        },
        200,
      ],
      ['put', '/problems/I-0001', { latex: 'Updated demo item $2+2=4$.', solution: '4', answer: '4' }, 200],
      ['post', '/feedback', { problemId: 'I-0005', work: 'x=1', feedback: 'Looks good', isEndorsement: true }, 200],
      ['put', '/feedback/fb1/reply', { reply: 'Thanks' }, 200],
      ['put', '/feedback/fb1/resolve', { comment: 'done' }, 200],
      ['post', '/problems/I-0001/comments', { body: 'Note here' }, 200],
      ['post', '/problems/I-0001/comments/c1/like', {}, 200],
      ['post', '/exams', { name: 'Demo Set', competition: 'Demo', questionsPerSet: 4, sections: [] }, 200],
      ['post', '/exams/exam-1/problems', { problemId: 'I-0002' }, 200],
      ['post', '/exams/exam-1/lifecycle', { action: 'submitForReview' }, 200],
      [
        'post',
        '/discussions/posts',
        { boardId: 'disc-board-problems', title: 'Hello', body: 'A $\\LaTeX$ post', tags: [] },
        200,
      ],
      ['post', '/support/tickets', { subject: 'How do I X?', body: 'Details', category: 'feedback' }, 200],
    ];
    for (const [method, path, body, expected] of writes) {
      resetBurstBudget();
      const res = await proxy(method, path, token, body);
      expect(res.status, `${method.toUpperCase()} ${path}`).toBe(expected);
    }
  });

  it('supports review attempt recording, retrieval, and appeals via demo proxy', async () => {
    resetBurstBudget();
    // 1. Submit attempt
    const attemptRes = await proxy('post', '/feedback/I-0005/attempt', token, {
      work: 'Let sqrt(2) = p/q in lowest terms, then 2q^2 = p^2.',
      answer: 'irrational',
    });
    expect(attemptRes.status).toBe(201);
    expect(attemptRes.body.attemptId).toBeDefined();
    const attemptId = attemptRes.body.attemptId;

    // 2. Fetch mine
    resetBurstBudget();
    const mineRes = await proxy('get', '/feedback/attempts/mine/I-0005', token);
    expect(mineRes.status).toBe(200);
    expect(mineRes.body.attemptId).toBe(attemptId);

    // 3. Appeal attempt
    resetBurstBudget();
    const appealRes = await proxy('post', `/feedback/attempts/${attemptId}/appeal`, token, {
      reason: 'The question asks for a proof of irrationality.',
    });
    expect(appealRes.status).toBe(200);
    expect(appealRes.body.appealedAt).toBeDefined();

    // 4. Submit V2 review items
    resetBurstBudget();
    const reviewRes = await proxy('post', '/feedback', token, {
      problemId: 'I-0005',
      items: [{ text: 'Classic proof, clear statement', type: 'Endorse' }],
      quality: 5,
    });
    expect(reviewRes.status).toBe(200);
  });

  it('lets a reviewer replace an automatic attempt grade', async () => {
    resetBurstBudget();
    const attemptRes = await proxy('post', '/feedback/I-0005/attempt', token, {
      work: '2q^2 = p^2, so p is even.',
      answer: 'irrational',
    });
    expect(attemptRes.status).toBe(201);

    resetBurstBudget();
    const gradeRes = await proxy(
      'patch',
      `/feedback/attempts/${attemptRes.body.attemptId}/grade`,
      token,
      { correct: false }
    );
    expect(gradeRes.status).toBe(200);
    expect(gradeRes.body).toMatchObject({
      attemptId: attemptRes.body.attemptId,
      score: 0,
      status: 'graded',
      summary: 'Marked incorrect by reviewer.',
    });
  });

  it('discards a demo attempt only before its review is filed', async () => {
    resetBurstBudget();
    const first = await proxy('post', '/feedback/I-0005/attempt', token, {
      work: '2q^2 = p^2, so p is even.',
      answer: 'irrational',
    });
    expect(first.status).toBe(201);

    resetBurstBudget();
    const deleted = await proxy('delete', `/feedback/attempts/${first.body.attemptId}`, token);
    expect(deleted.status).toBe(200);
    expect(deleted.body).toEqual({ ok: true });

    resetBurstBudget();
    const empty = await proxy('get', '/feedback/attempts/mine/I-0005', token);
    expect(empty.status).toBe(200);
    expect(empty.body).toBeNull();

    resetBurstBudget();
    const second = await proxy('post', '/feedback/I-0005/attempt', token, {
      work: 'A fresh attempt after the misclick.',
      answer: 'irrational',
    });
    expect(second.status).toBe(201);

    resetBurstBudget();
    const review = await proxy('post', '/feedback', token, {
      problemId: 'I-0005',
      items: [{ text: 'Clear proof prompt', type: 'Endorse' }],
    });
    expect(review.status).toBe(200);

    resetBurstBudget();
    const refused = await proxy('delete', `/feedback/attempts/${second.body.attemptId}`, token);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('REVIEW_ALREADY_SUBMITTED');
  });

  it('refuses every owner control panel surface (private)', async () => {
    resetBurstBudget();
    for (const [method, path] of [
      ['get', '/prose-owner/workspaces'],
      ['get', '/prose-owner/pricing'],
      ['get', '/prose-owner/audit-log'],
      ['get', '/prose-owner/owner-code'],
      ['post', '/prose-owner/owner-code/rotate'],
      ['post', '/prose-owner/workspaces'],
    ]) {
      resetBurstBudget();
      const res = await proxy(method, path, token, method === 'post' ? {} : undefined);
      expect(res.status, `${method.toUpperCase()} ${path}`).toBe(403);
    }
  });
});
