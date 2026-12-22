import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const { db, assertPlanAllows, attachmentState } = vi.hoisted(() => ({
  db: {
    problem: {
      findMany: vi.fn(),
      create: vi.fn(),
      count: vi.fn(),
    },
  },
  assertPlanAllows: vi.fn(),
  attachmentState: {
    bytes: 0,
    max: 100,
    quota: 1000,
  },
}));

vi.mock('../lib/db.js', () => ({ default: db }));
vi.mock('../lib/organization.js', () => ({ canAdministerContent: () => true }));
vi.mock('../lib/billing.js', () => ({ assertPlanAllows }));
vi.mock('../lib/secureRecords.js', () => ({ problemSecureData: (value) => value }));
vi.mock('../lib/problemIds.js', () => ({
  formatProblemDisplayId: (prefix, number) => `${prefix}-${String(number).padStart(4, '0')}`,
  normalizeProblemIdPrefix: () => 'I',
}));
vi.mock('../lib/problemDuplicates.js', () => ({ canonicalStatementHash: (value) => `hash:${value}` }));
vi.mock('../lib/searchIndex.js', () => ({ indexProblemSearch: async () => {} }));
vi.mock('../lib/attachments.js', () => ({
  MAX_ATTACHMENT_BYTES: attachmentState.max,
  attachmentQuotaBytes: () => attachmentState.quota,
  organizationAttachmentBytes: async () => attachmentState.bytes,
  payloadAttachments: (fields) =>
    fields.flatMap((field) => {
      const matches = String(field || '').match(/data:image\/png;base64,([A-Za-z0-9+/=]+)/g) || [];
      return matches.map((match) => Buffer.from(match.split(',')[1] || '', 'base64').length);
    }),
}));

const { default: router } = await import('../routes/import.js');
const app = express()
  .use(express.json())
  .use((req, _res, next) => {
    req.userId = 'user-1';
    req.activeOrganization = {
      id: 'org-1',
      settings: { attachmentQuotaMb: 1 },
      problemIdPrefix: 'I',
    };
    req.activeMembership = { role: 'prose_manager', status: 'approved' };
    next();
  })
  .use('/import', router);

const row = (payload, extra = {}) => ({
  index: 2,
  valid: true,
  payload: {
    latex: 'Find x',
    topics: ['Algebra'],
    answer: '5',
    solution: 'work',
    notes: '',
    stage: 'Idea',
    ...payload,
  },
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  attachmentState.bytes = 0;
  attachmentState.max = 100;
  attachmentState.quota = 1000;
  assertPlanAllows.mockResolvedValue({
    usage: { problems: 0 },
    limits: { problems: null },
  });
  db.problem.findMany.mockResolvedValue([]);
  db.problem.create.mockImplementation(async ({ data }) => ({
    id: `p-${db.problem.create.mock.calls.length}`,
    displayId: data.displayId,
    ...data,
  }));
});

describe('import commit validation', () => {
  it('rejects a client row that claims source tex but starts with a formula character', async () => {
    const res = await request(app)
      .post('/import/commit')
      .send({ rows: [row({ latex: '=cmd|calc' }, { source: 'tex' })] });
    expect(res.status).toBe(400);
    expect(res.body.error?.code || res.body.code).toBe('NO_VALID_ROWS');
    expect(db.problem.create).not.toHaveBeenCalled();
  });

  it('rejects an arbitrary stage', async () => {
    const res = await request(app)
      .post('/import/commit')
      .send({ rows: [row({ stage: 'Published' })] });
    expect(res.status).toBe(400);
    expect(db.problem.create).not.toHaveBeenCalled();
  });

  it('accepts a numeric negative answer and a valid stage', async () => {
    const res = await request(app)
      .post('/import/commit')
      .send({ rows: [row({ answer: '-5', stage: 'Endorsed' })] });
    expect(res.status).toBe(200);
    expect(res.body.created).toBe(1);
    expect(db.problem.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ answer: '-5', stage: 'Endorsed' }),
    }));
  });

  it('checks the plan limit per row instead of importing past the cap', async () => {
    assertPlanAllows.mockResolvedValue({ usage: { problems: 0 }, limits: { problems: 1 } });
    const res = await request(app)
      .post('/import/commit')
      .send({ rows: [row({ latex: 'First' }), row({ latex: 'Second' })] });
    expect(res.status).toBe(200);
    expect(res.body.created).toBe(1);
    expect(res.body.failed).toBe(1);
    expect(db.problem.create).toHaveBeenCalledTimes(1);
  });

  it('checks each row attachment size and the workspace quota', async () => {
    const tooBig = `data:image/png;base64,${Buffer.alloc(200).toString('base64')}`;
    const res = await request(app)
      .post('/import/commit')
      .send({ rows: [row({ latex: `See ${tooBig}` })] });
    expect(res.status).toBe(200);
    expect(res.body.created).toBe(0);
    expect(db.problem.create).not.toHaveBeenCalled();

    attachmentState.quota = 15;
    const six = `data:image/png;base64,${Buffer.alloc(6).toString('base64')}`;
    const eleven = `data:image/png;base64,${Buffer.alloc(11).toString('base64')}`;
    db.problem.create.mockClear();
    const quotaRes = await request(app)
      .post('/import/commit')
      .send({ rows: [row({ latex: `A ${six}` }), row({ latex: `B ${eleven}` })] });
    expect(quotaRes.body.created).toBe(1);
    expect(db.problem.create).toHaveBeenCalledTimes(1);
  });
});
