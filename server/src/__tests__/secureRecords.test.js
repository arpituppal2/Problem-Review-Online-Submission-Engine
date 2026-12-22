// E4 parity tests: the factory-based secure records must encrypt at write,
// decrypt at serialize, strip ciphertexts, and honor per-model behavior
// (email masking, exam options, relation recursion, nullable nulls).
import { describe, it, expect, beforeEach } from 'vitest';

process.env.PROSE_FIELD_ENCRYPTION_KEY = process.env.PROSE_FIELD_ENCRYPTION_KEY || 'test-encryption-key';

const {
  userSecureData,
  serializeUser,
  problemSecureData,
  serializeProblem,
  feedbackSecureData,
  serializeFeedback,
  examSecureData,
  serializeExam,
  tournamentSecureData,
  serializeTournament,
  examCommentSecureData,
  serializeExamComment,
  supportTicketSecureData,
  serializeSupportTicket,
  supportMessageSecureData,
  serializeSupportMessage,
  testsolveResponseSecureData,
  serializeExamsolveResponse,
  testsolveOverallSecureData,
  serializeExamsolveOverall,
} = await import('../lib/secureRecords.js');

beforeEach(() => {
  process.env.NODE_ENV = 'test';
});

const expectEncrypted = (out, field) => {
  expect(out[field]).toBe('__encrypted__'); // placeholder plaintext with key set
  expect(out[`${field}Ciphertext`]).toMatch(/^enc:v1:/);
};

describe('user records', () => {
  it('writes encrypted fields with the email mask', () => {
    const out = userSecureData({
      email: 'player@example.com',
      firstName: 'Ada',
      lastName: 'L',
      mathExp: '3',
    });
    expect(out.email).toBe('__encrypted__'); // masked, not the real email
    expect(out.emailCiphertext).toMatch(/^enc:v1:/);
    expectEncrypted(out, 'firstName');
    expectEncrypted(out, 'lastName');
    expectEncrypted(out, 'mathExp');
  });

  it('serializes back to plaintext and strips sensitive fields', () => {
    const record = {
      id: 'u1',
      email: '__encrypted__',
      emailCiphertext: userSecureData({ email: 'a@b.c' }).emailCiphertext,
      firstName: '__encrypted__',
      firstNameCiphertext: userSecureData({ firstName: 'Ada' }).firstNameCiphertext,
      password: 'hash',
      passwordVersion: 2,
      emailHash: 'h',
      activeOrganizationId: 'org-1',
      organizationMemberships: [],
    };
    const safe = serializeUser(record);
    expect(safe.email).toBe('a@b.c');
    expect(safe.firstName).toBe('Ada');
    expect(safe).not.toHaveProperty('password');
    expect(safe).not.toHaveProperty('emailHash');
    expect(safe).not.toHaveProperty('activeOrganizationId');
    expect(safe).not.toHaveProperty('emailCiphertext');
  });

  it('returns null passthrough', () => {
    expect(serializeUser(null)).toBeNull();
  });
});

describe('problem records', () => {
  it('round-trips all five fields and recurses into relations', () => {
    const data = problemSecureData({
      latex: 'x^2',
      solution: 's',
      answer: '4',
      notes: 'n',
      sourceNotes: 'sn',
    });
    const record = {
      id: 'p1',
      latex: data.latex,
      latexCiphertext: data.latexCiphertext,
      solution: data.solution,
      solutionCiphertext: data.solutionCiphertext,
      answer: data.answer,
      answerCiphertext: data.answerCiphertext,
      notes: data.notes,
      notesCiphertext: data.notesCiphertext,
      sourceNotes: data.sourceNotes,
      sourceNotesCiphertext: data.sourceNotesCiphertext,
      author: {
        id: 'u1',
        firstName: '__encrypted__',
        firstNameCiphertext: userSecureData({ firstName: 'Ada' }).firstNameCiphertext,
      },
      feedbacks: [
        {
          id: 'f1',
          answer: '__encrypted__',
          answerCiphertext: feedbackSecureData({ answer: 'a1' }).answerCiphertext,
        },
      ],
    };
    const safe = serializeProblem(record);
    expect(safe.latex).toBe('x^2');
    expect(safe.answer).toBe('4');
    expect(safe.author.firstName).toBe('Ada');
    expect(safe.feedbacks[0].answer).toBe('a1');
    expect(safe).not.toHaveProperty('latexCiphertext');
  });
});

describe('feedback records', () => {
  it('round-trips nullable authorReply', () => {
    const data = feedbackSecureData({ answer: 'a', work: 'w', feedback: 'f', authorReply: null });
    const safe = serializeFeedback({
      ...data,
      authorReply: data.authorReply,
      authorReplyCiphertext: data.authorReplyCiphertext,
    });
    expect(safe.answer).toBe('a');
    expect(safe.work).toBe('w');
    expect(safe.feedback).toBe('f');
    expect(safe.authorReply).toBeNull();
  });
});

describe('exam records', () => {
  it('only exposes testsolvePassword when asked', () => {
    const data = examSecureData({
      competition: 'ICMT',
      name: 'R1',
      description: null,
      testsolvePassword: 'pw',
    });
    const base = { ...data, id: 'e1' };

    const without = serializeExam(base);
    expect(without.competition).toBe('ICMT');
    expect(without).not.toHaveProperty('testsolvePassword');

    const withPw = serializeExam(base, { includeTestsolvePassword: true });
    expect(withPw.testsolvePassword).toBe('pw');
  });

  it('decrypts problem + pinnedContent inside examProblemAssignments', () => {
    const problem = problemSecureData({ latex: 'x^2', solution: 's', answer: '4' });
    // The version-pin helper stores the ciphertext in pinnedContent (or the
    // legacy plaintext when unencrypted); the serializer must decrypt it.
    const pinnedContent = {
      latex: problem.latexCiphertext,
      solution: problem.solutionCiphertext,
      answer: problem.answerCiphertext,
    };
    const base = {
      id: 'e1',
      competition: '__encrypted__',
      competitionCiphertext: examSecureData({ competition: 'ICMT' }).competitionCiphertext,
      name: '__encrypted__',
      nameCiphertext: examSecureData({ name: 'R1' }).nameCiphertext,
      examProblemAssignments: [
        {
          id: 'a1',
          problemId: 'p1',
          sectionIndex: 0,
          slotIndex: 0,
          pinnedRevisionId: null,
          pinnedVersion: null,
          pinnedContent,
          problem: {
            id: 'p1',
            latex: problem.latex,
            latexCiphertext: problem.latexCiphertext,
            solution: problem.solution,
            solutionCiphertext: problem.solutionCiphertext,
            answer: problem.answer,
            answerCiphertext: problem.answerCiphertext,
            author: {
              id: 'u1',
              firstName: '__encrypted__',
              firstNameCiphertext: userSecureData({ firstName: 'Ada' }).firstNameCiphertext,
              lastName: '__encrypted__',
              lastNameCiphertext: userSecureData({ lastName: 'L' }).lastNameCiphertext,
              initials: 'AL',
            },
          },
        },
      ],
    };
    const safe = serializeExam(base);
    const assign = safe.examProblemAssignments[0];
    expect(assign.problem.latex).toBe('x^2');
    expect(assign.problem.answer).toBe('4');
    expect(assign.problem.author.firstName).toBe('Ada');
    expect(assign.pinnedContent.latex).toBe('x^2');
    expect(assign.pinnedContent.answer).toBe('4');
    expect(assign.problem).not.toHaveProperty('latexCiphertext');
  });

  it('decrypts a nested tournament name', () => {
    const secure = tournamentSecureData({ name: 'JHMT', description: null });
    const base = {
      id: 'e1',
      competition: '__encrypted__',
      competitionCiphertext: examSecureData({ competition: 'ICMT' }).competitionCiphertext,
      name: '__encrypted__',
      nameCiphertext: examSecureData({ name: 'R1' }).nameCiphertext,
      tournament: { id: 't1', name: secure.name, nameCiphertext: secure.nameCiphertext },
    };
    const safe = serializeExam(base);
    expect(safe.tournament.name).toBe('JHMT');
  });
});

describe('tournament records', () => {
  it('decrypts nested round names', () => {
    const data = tournamentSecureData({ name: 'JHMT', description: null });
    const round = {
      id: 'r1',
      name: '__encrypted__',
      nameCiphertext: userSecureData({ firstName: 'R1' }).firstNameCiphertext,
    };
    const safe = serializeTournament({ ...data, rounds: [round] });
    expect(safe.name).toBe('JHMT');
    expect(safe.rounds[0].name).toBe('R1');
    // Legacy behavior: nameCiphertext is set to undefined (dropped by JSON).
    expect(safe.rounds[0].nameCiphertext).toBeUndefined();
  });
});

describe('comment / support / testsolve records', () => {
  it('round-trips exam comments', () => {
    const data = examCommentSecureData('nice');
    const safe = serializeExamComment({ ...data, id: 'c1' });
    expect(safe.body).toBe('nice');
  });

  it('round-trips support tickets and messages', () => {
    const msgData = supportMessageSecureData('hello');
    const msg = serializeSupportMessage({ ...msgData, id: 'm1' });
    expect(msg.body).toBe('hello');

    const ticketData = supportTicketSecureData({ subject: 'bug', body: 'details' });
    const ticket = serializeSupportTicket({ ...ticketData, messages: [{ ...msgData, id: 'm1' }] });
    expect(ticket.subject).toBe('bug');
    expect(ticket.messages[0].body).toBe('hello');
  });

  it('round-trips testsolve responses and overall', () => {
    const respData = testsolveResponseSecureData({ answer: '42', workArea: 'w', comment: 'c' });
    const resp = serializeExamsolveResponse({ ...respData, id: 'r1' });
    expect(resp.answer).toBe('42');

    const overallData = testsolveOverallSecureData({ generalComments: 'g', difficultyNotes: 'd' });
    const overall = serializeExamsolveOverall({ ...overallData, id: 'o1' });
    expect(overall.generalComments).toBe('g');
    expect(overall.difficultyNotes).toBe('d');
  });

  it('skips undefined fields in secureData', () => {
    const out = testsolveResponseSecureData({ answer: '1' });
    expect(out.answerCiphertext).toBeDefined();
    expect(out).not.toHaveProperty('workArea');
  });
});

describe('placeholder leak prevention', () => {
  it('does not leak __encrypted__ when decryption fails', () => {
    // Simulate a record where the plaintext is the placeholder but the
    // ciphertext is missing or corrupt (e.g. key was rotated).
    const record = {
      id: 'f1',
      feedback: '__encrypted__',
      feedbackCiphertext: null,
      answer: '__encrypted__',
      answerCiphertext: null,
      work: '__encrypted__',
      workCiphertext: null,
      authorReply: '__encrypted__',
      authorReplyCiphertext: null,
    };
    const safe = serializeFeedback(record);
    expect(safe.feedback).toBe('');
    expect(safe.answer).toBe('');
    expect(safe.work).toBe('');
    expect(safe.authorReply).toBe(null);
    expect(safe.feedback).not.toBe('__encrypted__');
  });

  it('does not leak __encrypted__ for user names', () => {
    const record = {
      id: 'u1',
      email: '__encrypted__',
      emailCiphertext: null,
      firstName: '__encrypted__',
      firstNameCiphertext: null,
      lastName: '__encrypted__',
      lastNameCiphertext: null,
    };
    const safe = serializeUser(record);
    expect(safe.firstName).toBe('');
    expect(safe.lastName).toBe('');
    expect(safe.email).toBe('');
    expect(safe.firstName).not.toBe('__encrypted__');
  });
});
