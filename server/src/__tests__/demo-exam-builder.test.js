// Regression: the demo proxy's exams predate the test→exam migration. The demo
// data only carries the old shape (`slots`/`problems`/`status`), but the client's
// exam builder (ExamDetail/ExamManager) reads the new shape (`sections`,
// `examProblemAssignments`, `lifecycle`, `assignedCount`). Before the bridge, the
// demo exam builder rendered "0 of 1 slots filled" with one empty slot despite
// seeded exams carrying 4 problems, and every write action (add/remove problem,
// save settings, lifecycle) was a silent no-op because the handlers only matched
// the pre-rename `/tests/...` paths. These tests pin the bridge and the write
// handlers so the "Build Exams" demo beat cannot silently regress.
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

describe('demo exam builder', () => {
  let token;

  beforeEach(async () => {
    resetBurstBudget();
    const session = await request(app).post('/api/demo/session').send({});
    token = session.body.token;
  });

  it('serializes exams in the new client shape (sections + assignments + lifecycle)', async () => {
    resetBurstBudget();
    const res = await proxy('get', '/exams/exam-1', token);
    expect(res.status).toBe(200);
    const exam = res.body;
    expect(Array.isArray(exam.sections)).toBe(true);
    expect(exam.sections.length).toBeGreaterThan(0);
    expect(exam.sections[0].slotCount).toBe(6);
    expect(exam.lifecycle).toBe('Draft');
    // exam-1 seeds the curated six-problem review run.
    expect(Array.isArray(exam.examProblemAssignments)).toBe(true);
    expect(exam.examProblemAssignments.length).toBe(6);
    expect(exam.assignedCount).toBe(6);
    expect(exam.examProblemAssignments[0].problemId).toBe('I-0001');
    // Legacy shape is retained for the testsolve proxy.
    expect(Array.isArray(exam.problems)).toBe(true);
    expect(Array.isArray(exam.slots)).toBe(true);
  });

  it('returns searchable problems for the Add Problems drawer', async () => {
    resetBurstBudget();
    const res = await proxy('get', '/exams/exam-1/problems/search?q=sequence', token);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);
  });

  it('creates an exam, adds/removes problems, and transitions lifecycle', async () => {
    resetBurstBudget();
    const create = await proxy('post', '/exams', token, {
      name: 'Regression Exam',
      competition: 'Test',
      format: 'Review',
      label: 'Round 1',
      sections: [{ name: 'A', slotCount: 2 }],
      timeLimit: 30,
      tags: ['Algebra'],
    });
    expect(create.status).toBe(200);
    const id = create.body.id;
    expect(id).toBeTruthy();
    expect(create.body.lifecycle).toBe('Draft');
    expect(create.body.sections[0].slotCount).toBe(2);
    expect(create.body.examProblemAssignments.length).toBe(0);

    resetBurstBudget();
    const add1 = await proxy('post', `/exams/${id}/problems`, token, { problemId: 'I-0001' });
    expect(add1.status).toBe(200);
    expect(add1.body.examProblemAssignments.length).toBe(1);
    expect(add1.body.examProblemAssignments[0].problemId).toBe('I-0001');
    expect(add1.body.assignedCount).toBe(1);

    resetBurstBudget();
    const add2 = await proxy('post', `/exams/${id}/problems`, token, { problemId: 'I-0003' });
    expect(add2.body.examProblemAssignments.length).toBe(2);

    const assignmentId = add2.body.examProblemAssignments[0].id;
    resetBurstBudget();
    const remove = await proxy('delete', `/exams/${id}/problems/${assignmentId}`, token);
    expect(remove.status).toBe(200);
    expect(remove.body.examProblemAssignments.length).toBe(1);

    resetBurstBudget();
    const directPublish = await proxy('post', `/exams/${id}/lifecycle`, token, { action: 'publish' });
    expect(directPublish.status).toBe(400);

    resetBurstBudget();
    const officialBeforeApproval = await proxy('post', `/tests/${id}/publish-official`, token);
    expect(officialBeforeApproval.status).toBe(400);

    resetBurstBudget();
    const submit = await proxy('post', `/exams/${id}/lifecycle`, token, { action: 'submitForReview' });
    expect(submit.status).toBe(200);
    expect(submit.body.lifecycle).toBe('Review');

    resetBurstBudget();
    const selfApprove = await proxy('post', `/exams/${id}/lifecycle`, token, { action: 'approve' });
    expect(selfApprove.status).toBe(403);

    resetBurstBudget();
    const archive = await proxy('post', `/exams/${id}/lifecycle`, token, { action: 'archive' });
    expect(archive.body.lifecycle).toBe('Archived');
  });

  it('creates and updates a power_round document with packet config', async () => {
    resetBurstBudget();
    const create = await proxy('post', '/exams', token, {
      name: 'Power Round: Space',
      sections: [{ name: 'Part I', slotCount: 3 }],
      documentKind: 'power_round',
      packetConfig: {
        theme: 'Space Exploration',
        pageStyle: 'modern',
        logoUrl: 'https://example.com/logo.png',
        coverNote: '60 minutes, no calculators',
        hintRelease: 'locked',
      },
    });
    expect(create.status).toBe(200);
    expect(create.body.documentKind).toBe('power_round');
    expect(create.body.packetConfig.theme).toBe('Space Exploration');
    expect(create.body.packetConfig.hintRelease).toBe('locked');

    resetBurstBudget();
    const save = await proxy('put', `/exams/${create.body.id}`, token, {
      documentKind: 'packet',
      packetConfig: { theme: 'Number Theory', pageStyle: 'handout', coverNote: 'Team packet' },
    });
    expect(save.status).toBe(200);
    expect(save.body.documentKind).toBe('packet');
    expect(save.body.packetConfig.pageStyle).toBe('handout');
  });

  it("edits a slot's packet structure via PUT /exams/:id/slots/:assignmentId", async () => {
    resetBurstBudget();
    const create = await proxy('post', '/exams', token, {
      name: 'PR Demo',
      documentKind: 'power_round',
      sections: [{ name: 'A', slotCount: 2 }],
    });
    const examId = create.body.id;
    resetBurstBudget();
    const add = await proxy('post', `/exams/${examId}/problems`, token, { problemId: 'I-0001' });
    const assignmentId = add.body.examProblemAssignments[0].id;

    resetBurstBudget();
    const save = await proxy('put', `/exams/${examId}/slots/${assignmentId}`, token, {
      hintOrder: 1,
      hintText: 'Try squares',
      revealDelay: 15,
      dependsOn: null,
    });
    expect(save.status).toBe(200);
    expect(save.body.hintOrder).toBe(1);
    expect(save.body.hintText).toBe('Try squares');
    expect(save.body.revealDelay).toBe(15);

    // Round-trip: the serialized exam carries the packet fields back.
    resetBurstBudget();
    const fetched = await proxy('get', `/exams/${examId}`, token);
    expect(fetched.body.examProblemAssignments[0].hintOrder).toBe(1);
    expect(fetched.body.examProblemAssignments[0].hintText).toBe('Try squares');
  });

  it('persists save-settings (PUT /exams/:id) and maps format/label/tags', async () => {
    resetBurstBudget();
    const save = await proxy('put', '/exams/exam-2', token, {
      name: 'Renamed Demo Exam',
      format: 'Team Review',
      label: 'Team Round',
      tags: ['Geometry'],
      sections: [{ name: 'Sec 1', slotCount: 5 }],
    });
    expect(save.status).toBe(200);
    expect(save.body.name).toBe('Renamed Demo Exam');
    expect(save.body.roundType).toBe('Team Review');
    expect(save.body.roundName).toBe('Team Round');
    expect(save.body.examTopics).toEqual(['Geometry']);
    expect(save.body.sections[0].slotCount).toBe(5);
  });
});
