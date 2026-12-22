const POLICY_GLOBAL = 'global_number';
const POLICY_INITIALS = 'initials_sequence';
const POLICY_TOPIC = 'topic_sequence';
const POLICY_AUTHOR = 'author_name_sequence';
const POLICY_ROUND_SLOT = 'round_slot';

import { readEncrypted } from './security.js';

export const PROBLEM_ID_POLICIES = [
  POLICY_GLOBAL,
  POLICY_INITIALS,
  POLICY_TOPIC,
  POLICY_AUTHOR,
  POLICY_ROUND_SLOT,
];

const sequenceWidthForPolicy = (policy) => (policy === POLICY_TOPIC ? 3 : 4);
const pad = (value, policy) => String(value).padStart(sequenceWidthForPolicy(policy), '0');

const slugPart = (value, fallback) => {
  const cleaned = String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '')
    .toUpperCase();
  return cleaned || fallback;
};

const topicCode = (topic) => {
  const value = String(topic || '').trim();
  if (!value) return 'GEN';
  const known = {
    Writing: 'WRI',
    Design: 'DES',
    Engineering: 'ENG',
    Strategy: 'STR',
    Operations: 'OPS',
    Research: 'RES',
    'Computer Science': 'CS',
    Logic: 'LOG',
    Puzzle: 'PUZ',
    Algebra: 'ALG',
    Geometry: 'GEO',
    Combinatorics: 'COM',
    'Number Theory': 'NT',
  };
  if (known[value]) return known[value];
  const words = value.split(/\s+/).filter(Boolean);
  if (words.length > 1)
    return words
      .map((word) => word[0])
      .join('')
      .slice(0, 4)
      .toUpperCase();
  return slugPart(value, 'GEN').slice(0, 4);
};

export const normalizeProblemIdPolicy = (policy) =>
  PROBLEM_ID_POLICIES.includes(policy) ? policy : POLICY_GLOBAL;

export const normalizeProblemIdPrefix = (prefix) =>
  String(prefix || 'I')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 8) || 'I';

const effectivePolicy = (policy) => {
  const normalized = normalizeProblemIdPolicy(policy);
  return normalized === POLICY_ROUND_SLOT ? POLICY_GLOBAL : normalized;
};

const prefixForPolicy = (policy, { organization, user, topics }) => {
  if (policy === POLICY_INITIALS) return slugPart(user?.initials, organization?.problemIdPrefix || 'I');
  if (policy === POLICY_TOPIC) return topicCode(topics?.[0]);
  if (policy === POLICY_AUTHOR)
    return slugPart(
      readEncrypted(user || {}, 'lastName', 'lastNameCiphertext', user?.lastName || ''),
      user?.initials || 'AUTHOR'
    ).slice(0, 12);
  return slugPart(normalizeProblemIdPrefix(organization?.problemIdPrefix), 'I');
};

export const formatProblemDisplayId = (prefix, sequence, policy) => `${prefix}-${pad(sequence, policy)}`;

export const buildProblemDisplayPrefix = ({ organization, user, topics, policy }) =>
  prefixForPolicy(effectivePolicy(policy || organization?.problemIdPolicy), { organization, user, topics });

const numberFromDisplayId = (displayId, prefix) => {
  const match = String(displayId || '').match(
    new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-?(\\d+)$`, 'i')
  );
  return match ? Number(match[1]) : null;
};

export const generateProblemDisplayId = async (prisma, { organization, user, topics }) => {
  const policy = effectivePolicy(organization?.problemIdPolicy);
  const prefix = prefixForPolicy(policy, { organization, user, topics });

  const existing = await prisma.problem.findMany({
    where: {
      organizationId: organization?.id || null,
      displayId: { not: null },
    },
    select: { displayId: true },
  });

  const max = existing.reduce((current, problem) => {
    const value = numberFromDisplayId(problem.displayId, prefix);
    return value != null && value > current ? value : current;
  }, 0);

  return formatProblemDisplayId(prefix, max + 1, policy);
};

// Create a problem with a collision-safe display ID. `generateProblemDisplayId`
// reads the current max then writes, so two concurrent creates can mint the same
// ID and trip the `@@unique([organizationId, displayId])` constraint. Retry on
// that exact Prisma error so a teammate creating at the same moment doesn't see
// a 500. `data` may already carry a `displayId` (bulk import sequencer); that
// value is reused as-is and never recomputed here.
export const createProblemWithUniqueDisplayId = async (
  prisma,
  { organization, user, topics, data, maxAttempts = 5 }
) => {
  const needsFreshId = data?.displayId === undefined;
  let lastError;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const displayId = needsFreshId
        ? await generateProblemDisplayId(prisma, { organization, user, topics })
        : data.displayId;
      return await prisma.problem.create({ data: { ...data, displayId } });
    } catch (error) {
      lastError = error;
      if (error?.code !== 'P2002' || attempt === maxAttempts - 1) throw error;
    }
  }
  throw lastError;
};

export const regenerateProblemDisplayIds = async (prisma, { organization }) => {
  const policy = effectivePolicy(organization?.problemIdPolicy);
  const organizationId = organization?.id;
  if (!organizationId) return { changed: 0, total: 0 };

  const problems = await prisma.problem.findMany({
    where: { organizationId },
    select: {
      id: true,
      displayId: true,
      displayIdAliases: true,
      topics: true,
      updatedAt: true,
      author: {
        select: {
          firstName: true,
          firstNameCiphertext: true,
          lastName: true,
          lastNameCiphertext: true,
          initials: true,
        },
      },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });

  const counters = new Map();
  const planned = problems.map((problem) => {
    const prefix = prefixForPolicy(policy, {
      organization,
      user: problem.author,
      topics: problem.topics || [],
    });
    const next = (counters.get(prefix) || 0) + 1;
    counters.set(prefix, next);
    return {
      problem,
      displayId: formatProblemDisplayId(prefix, next, policy),
    };
  });

  const finalOwners = new Map(planned.map((item) => [item.displayId, item.problem.id]));
  const changed = planned.filter((item) => item.problem.displayId !== item.displayId).length;
  if (!planned.length) return { changed: 0, total: 0 };

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      UPDATE "Problem"
      SET "displayId" = CONCAT('__PROSE_REKEY__', "id")
      WHERE "organizationId" = ${organizationId}
    `;

    for (const item of planned) {
      const { problem } = item;
      const aliases = new Set(problem.displayIdAliases || []);
      if (problem.displayId && problem.displayId !== item.displayId) aliases.add(problem.displayId);
      aliases.delete(item.displayId);
      for (const alias of [...aliases]) {
        const finalOwner = finalOwners.get(alias);
        if (finalOwner && finalOwner !== problem.id) aliases.delete(alias);
      }
      await tx.problem.update({
        where: { id: problem.id },
        data: {
          displayId: item.displayId,
          displayIdAliases: [...aliases],
          updatedAt: problem.updatedAt,
        },
      });
    }
  });

  return { changed, total: planned.length };
};

// Display IDs are stored dashed (TW-0017, O1-0003, 1M-0001) but people type
// them lowercase or dashless; after an org re-key the dashless form is
// nobody's alias, so it 404s. Prefixes can contain digits (initials "1M",
// org prefix "O1") or be all digits, so accept any alphanumeric prefix when
// the code is dashed; dashless guesses require a letter so plain numbers never
// turn into codes. Match both spellings, plus the caller's raw input and the
// uppercase form for lowercase typers.
// ponytail: no zero-padding variants (TW17 ≠ TW-0017); add if users type unpadded.
export const problemLocatorVariants = (locator) => {
  const raw = String(locator || '');
  const variants = new Set([raw]);
  const add = (prefix, digits, requireLetter = true) => {
    if (!prefix || !digits || !/^[A-Za-z0-9]+$/.test(prefix)) return;
    if (requireLetter && !/[A-Za-z]/.test(prefix)) return;
    if (!/^\d+$/.test(digits)) return;
    const upper = prefix.toUpperCase();
    variants.add(`${upper}-${digits}`);
    variants.add(`${upper}${digits}`);
  };
  const dashed = raw.match(/^([A-Za-z0-9]+)-(\d+)$/);
  if (dashed) {
    add(dashed[1], dashed[2], false);
    return [...variants];
  }
  const trailing = raw.match(/\d+$/)?.[0];
  if (trailing) {
    // Split after the last letter: 1M0001 -> 1M + 0001, TW0017 -> TW + 0017.
    add(raw.slice(0, raw.length - trailing.length), trailing);
  }
  // A prefix can end with digits (O1-0003 -> O10003). Display IDs use a
  // 4-digit sequence, so also try splitting off the last 4 digits when the
  // prefix before them ends with a digit.
  if (raw.length > 4 && /^\d{4}$/.test(raw.slice(-4))) {
    const prefix = raw.slice(0, -4);
    if (/\d$/.test(prefix) && /[A-Za-z]/.test(prefix)) add(prefix, raw.slice(-4));
  }
  return [...variants];
};

const currentProblemLookup = (locator) => ({
  OR: [{ id: String(locator || '') }, { displayId: { in: problemLocatorVariants(locator) } }],
});

const historicalProblemLookup = (locator) => ({
  displayIdAliases: { hasSome: problemLocatorVariants(locator) },
});

export const problemLookupWhere = (locator) => {
  const variants = problemLocatorVariants(locator);
  return {
    OR: [
      { id: String(locator || '') },
      { displayId: { in: variants } },
      { displayIdAliases: { hasSome: variants } },
    ],
  };
};

/**
 * Resolve one problem by URL id, display code or historical alias.
 *
 * A re-key leaves the old display code as an alias on its problem, and the
 * importer can later mint that code for a different problem. Both rows then
 * match the same locator, so an unordered OR can open the alias holder. Ask
 * for the row that owns the code first; only fall back to aliases when no
 * current id or display code matches.
 */
export const findProblemByLocator = async (prisma, locator, query = {}) => {
  const { where, ...rest } = query || {};
  const scope = where ? [where] : [];
  const current = await prisma.problem.findFirst({
    ...rest,
    where: { AND: [currentProblemLookup(locator), ...scope] },
  });
  if (current) return current;
  return prisma.problem.findFirst({
    ...rest,
    where: { AND: [historicalProblemLookup(locator), ...scope] },
  });
};

export const displayProblemId = (problem) => problem?.displayId || problem?.id || '';
