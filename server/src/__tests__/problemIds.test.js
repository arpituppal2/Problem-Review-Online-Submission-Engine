// Problem display-ID policy parity: the author_name_sequence policy must read
// the user's lastName through the encryption layer (masked plaintext column +
// ciphertext), otherwise it derives a prefix from the literal "__encrypted__".
import { describe, it, expect, beforeEach, vi } from 'vitest';

process.env.PROSE_FIELD_ENCRYPTION_KEY = process.env.PROSE_FIELD_ENCRYPTION_KEY || 'test-encryption-key';

const { buildProblemDisplayPrefix, createProblemWithUniqueDisplayId, findProblemByLocator } = await import('../lib/problemIds.js');
const { userSecureData } = await import('../lib/secureRecords.js');

beforeEach(() => {
  process.env.NODE_ENV = 'test';
});

describe('problem display id policies', () => {
  it('author_name_sequence derives the prefix from the decrypted lastName', () => {
    const secure = userSecureData({ firstName: 'Ada', lastName: 'Lovelace', mathExp: '' });
    const user = {
      initials: 'AL',
      lastName: secure.lastName, // '__encrypted__' when the key is set
      lastNameCiphertext: secure.lastNameCiphertext,
    };
    const prefix = buildProblemDisplayPrefix({
      organization: { problemIdPolicy: 'global_number', problemIdPrefix: 'I' },
      user,
      topics: [],
      policy: 'author_name_sequence',
    });
    expect(prefix).toBe('LOVELACE');
  });

  it('falls back to the plaintext lastName when there is no ciphertext', () => {
    const prefix = buildProblemDisplayPrefix({
      organization: { problemIdPolicy: 'global_number', problemIdPrefix: 'I' },
      user: { initials: 'BD', lastName: 'Byron' },
      topics: [],
      policy: 'author_name_sequence',
    });
    expect(prefix).toBe('BYRON');
  });

  it('retries with a fresh display id when a concurrent create claims the first one', async () => {
    const problems = [{ displayId: 'I-0001' }];
    const created = [];
    const prisma = {
      problem: {
        findMany: vi.fn(async () => problems),
        create: vi.fn(async ({ data }) => {
          if (data.displayId === 'I-0002' && !problems.some((p) => p.displayId === 'I-0002')) {
            // Simulate a concurrent create committing I-0002 between our read and write.
            problems.push({ displayId: 'I-0002' });
            const error = new Error('unique constraint');
            error.code = 'P2002';
            throw error;
          }
          created.push(data.displayId);
          return { id: 'p1', ...data };
        }),
      },
    };

    const result = await createProblemWithUniqueDisplayId(prisma, {
      organization: { id: 'org1', problemIdPolicy: 'global_number', problemIdPrefix: 'I' },
      user: {},
      topics: [],
      data: { organizationId: 'org1', latex: 'x' },
    });

    expect(result.displayId).toBe('I-0003');
    expect(created).toEqual(['I-0003']);
    expect(prisma.problem.findMany).toHaveBeenCalledTimes(2);
  });

  it('reuses a caller-provided display id without recomputing', async () => {
    const prisma = {
      problem: {
        findMany: vi.fn(async () => []),
        create: vi.fn(async ({ data }) => ({ id: 'p1', ...data })),
      },
    };

    const result = await createProblemWithUniqueDisplayId(prisma, {
      organization: { id: 'org1', problemIdPolicy: 'global_number', problemIdPrefix: 'I' },
      user: {},
      topics: [],
      data: { organizationId: 'org1', displayId: 'I-0042', latex: 'x' },
    });

    expect(result.displayId).toBe('I-0042');
    expect(prisma.problem.findMany).not.toHaveBeenCalled();
  });
});

describe('problemLookupWhere dash variants', () => {
  it('matches dashed and dashless spellings of the same id', async () => {
    const { problemLookupWhere } = await import('../lib/problemIds.js');
    const where = problemLookupWhere('TW0017');
    expect(where.OR).toContainEqual({ displayId: { in: ['TW0017', 'TW-0017'] } });
    expect(where.OR).toContainEqual({ displayIdAliases: { hasSome: ['TW0017', 'TW-0017'] } });
    const dashed = problemLookupWhere('tw-0017');
    expect(dashed.OR).toContainEqual({ displayId: { in: ['tw-0017', 'TW-0017', 'TW0017'] } });
    const uuid = problemLookupWhere('433ef1f0-97c9-42eb-b86d-9d7f11afcaf5');
    expect(uuid.OR).toContainEqual({ displayId: { in: ['433ef1f0-97c9-42eb-b86d-9d7f11afcaf5'] } });
  });

  it('matches prefixes that contain digits in lowercase and dashless forms', async () => {
    const { problemLookupWhere, problemLocatorVariants } = await import('../lib/problemIds.js');
    expect(problemLocatorVariants('1m-0001')).toEqual(['1m-0001', '1M-0001', '1M0001']);
    expect(problemLocatorVariants('1M0001')).toEqual(['1M0001', '1M-0001']);
    expect(problemLocatorVariants('o1-0003')).toEqual(['o1-0003', 'O1-0003', 'O10003']);
    expect(problemLocatorVariants('o10003')).toContain('O1-0003');
    expect(problemLocatorVariants('123-0004')).toEqual(['123-0004', '1230004']);
    expect(problemLocatorVariants('1230004')).toEqual(['1230004']);
    expect(problemLookupWhere('1m-0001').OR).toContainEqual({
      displayId: { in: ['1m-0001', '1M-0001', '1M0001'] },
    });
  });
});

describe('findProblemByLocator precedence', () => {
  it('returns the problem that owns the code before one that keeps it as an alias', async () => {
    const direct = { id: 'p77', displayId: 'MS-0077' };
    const findFirst = vi.fn(async () => direct);
    const result = await findProblemByLocator(
      { problem: { findFirst } },
      'MS-0077',
      { where: { organizationId: 'org1' } }
    );
    expect(result).toBe(direct);
    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(findFirst.mock.calls[0][0].where.AND).toEqual([
      { OR: [{ id: 'MS-0077' }, { displayId: { in: ['MS-0077', 'MS0077'] } }] },
      { organizationId: 'org1' },
    ]);
  });

  it('falls back to a historical alias only when no current id matches', async () => {
    const aliasOwner = { id: 'p33', displayId: 'MS-0033' };
    const findFirst = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(aliasOwner);
    const result = await findProblemByLocator({ problem: { findFirst } }, 'MS0077');
    expect(result).toBe(aliasOwner);
    expect(findFirst).toHaveBeenCalledTimes(2);
    expect(findFirst.mock.calls[0][0].where.AND).toEqual([
      { OR: [{ id: 'MS0077' }, { displayId: { in: ['MS0077', 'MS-0077'] } }] },
    ]);
    expect(findFirst.mock.calls[1][0].where.AND).toEqual([
      { displayIdAliases: { hasSome: ['MS0077', 'MS-0077'] } },
    ]);
  });
});
