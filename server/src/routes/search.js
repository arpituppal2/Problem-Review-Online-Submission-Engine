import express from 'express';
import { sendError } from '../lib/apiError.js';
import prisma from '../lib/db.js';
import { authenticate } from '../middleware/auth.js';
import { canAdministerContent, getCurrentOrganization, hasFeatureAccess } from '../lib/organization.js';
import { readEncrypted } from '../lib/security.js';
import { embedText, searchSimilarByVector, getEmbeddingConfig } from '../lib/embeddings.js';
import { redactProblemRow, submittedProblemIds } from '../lib/reviewVisibility.js';
import { searchIndexCount, searchIndexedProblemIds } from '../lib/searchIndex.js';
import { canViewExam } from '../lib/examAccess.js';

const router = express.Router();

const memberName = (membership) => {
  const user = membership?.user;
  if (!user) return null;
  const first = readEncrypted(user, 'firstName', 'firstNameCiphertext', user.firstName || '');
  const last = readEncrypted(user, 'lastName', 'lastNameCiphertext', user.lastName || '');
  return `${first} ${last}`.trim() || user.initials || null;
};

const truncate = (text, n = 140) => {
  const clean = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > n ? `${clean.slice(0, n)}…` : clean;
};

const authorName = (user) => {
  if (!user) return null;
  const first = readEncrypted(user, 'firstName', 'firstNameCiphertext', user.firstName || '');
  const last = readEncrypted(user, 'lastName', 'lastNameCiphertext', user.lastName || '');
  return `${first} ${last}`.trim() || user.initials || null;
};

// Exact displayId > prefix > contains > author > topic > content match — a director typing a real
// id always sees that problem first.
const problemScore = (problem, qLower, needleBare = '') => {
  const displayId = String(problem.displayId || '').toLowerCase();
  const bare = displayId.replace(/[-#\s]/g, '');
  if (displayId === qLower || (needleBare && bare === needleBare)) return 6;
  if (displayId.startsWith(qLower) || (needleBare && bare.startsWith(needleBare))) return 5;
  if (displayId.includes(qLower) || (needleBare && bare.includes(needleBare))) return 4;
  if (authorName(problem.author)?.toLowerCase().includes(qLower)) return 3;
  if ((problem.topics || []).some((t) => String(t).toLowerCase().includes(qLower))) return 2;
  return 1;
};

// GET /api/search?q= — org-scoped global search for the ⌘K palette.
// Content (latex/name) is encrypted at rest, so matching uses the indexable
// fields (displayId, id, aliases, topics, examType, roundType/roundName);
// the registry/pgvector path is the semantic-content search.
router.get('/', authenticate, async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q)
      return res.json({ problems: [], exams: [], topics: [], people: [], conversations: [] });
    const qLower = q.toLowerCase();

    const organization = await getCurrentOrganization(prisma, req.userId);
    const orgId = organization.id;

    // People: match initials (plaintext) plus decrypt-safe name fields when
    // the query looks like a name fragment. Prefer org members over admins-only.
    const allMembers = await prisma.organizationMembership.findMany({
      where: {
        organizationId: orgId,
        status: 'approved',
      },
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            firstNameCiphertext: true,
            lastName: true,
            lastNameCiphertext: true,
            initials: true,
            accountDeletionStatus: true,
          },
        },
      },
      take: 200,
    });
    const peopleRows = allMembers
      .filter((membership) => {
        const user = membership.user;
        if (!user) return false;
        if (user.accountDeletionStatus && user.accountDeletionStatus !== 'active') return false;
        const initials = String(user.initials || '').toLowerCase();
        const name = String(memberName(membership) || '').toLowerCase();
        return initials.includes(qLower) || name.includes(qLower);
      })
      .slice(0, 8);

    // Canonical tag set (manager-defined subject group + flat topics) plus any
    // distinct problem topics, so hashtags created inline stay searchable.
    const topicScan = await prisma.problem.findMany({
      where: { organizationId: orgId },
      select: { topics: true },
    });
    const allTopics = new Set([...(organization.tagGroups?.subject || []), ...(organization.topics || [])]);
    for (const row of topicScan) for (const t of row.topics || []) allTopics.add(t);
    const matchedTopics = [...allTopics]
      .filter((t) => String(t).toLowerCase().includes(qLower))
      .sort()
      .slice(0, 10);

    const isAdmin = req.activeMembership?.role === 'admin' || canAdministerContent(req.activeMembership, organization);
    const hasInventory = hasFeatureAccess(req.activeMembership, organization, 'inventory');
    const hasWrite = hasFeatureAccess(req.activeMembership, organization, 'write');
    const hasArchive = hasFeatureAccess(req.activeMembership, organization, 'archive');
    const canSeeExams = isAdmin || hasFeatureAccess(req.activeMembership, organization, 'exams');

    const canQueryProblems = isAdmin || hasInventory || hasWrite || hasArchive;
    const problemScope = [];
    if (!isAdmin && !hasInventory) {
      if (hasWrite) problemScope.push({ authorId: req.userId });
      if (hasArchive) problemScope.push({ stage: 'Archived' });
    }

    // Semantic content match: when an embedding endpoint is configured, embed
    // the query and run the org-scoped pgvector search. This is the sanctioned
    // path for encrypted content — never a decrypt-scan.
    let semanticIds = [];
    let semanticConfigured = false;
    if (canQueryProblems && getEmbeddingConfig().configured && qLower.length >= 3) {
      try {
        const vector = await embedText(q);
        const rows = await searchSimilarByVector(prisma, vector, orgId, { k: 8 });
        semanticIds = rows.map((r) => r.problemId);
        semanticConfigured = true;
      } catch {
        // Embedding failure is non-fatal — keyword/topic results still return.
      }
    }

    // Blind keyword index: encrypted statements are matched through keyed
    // HMAC tokens, so search reads no problem text. The old decrypt-scan below
    // only survives for a workspace whose index has not been backfilled yet
    // (indexCount === 0), and disappears from the path after one backfill.
    let indexedIds = [];
    let indexCount = 0;
    if (canQueryProblems && !semanticConfigured && qLower.length >= 2) {
      try {
        indexCount = await searchIndexCount(orgId);
        if (indexCount > 0) {
          indexedIds = await searchIndexedProblemIds(q, { organizationId: orgId, limit: 30 });
        }
      } catch {
        // A missing index key must degrade to the legacy scan, never a 500.
        indexCount = 0;
      }
    }
    const legacyScan =
      canQueryProblems && !semanticConfigured && indexCount === 0 && qLower.length >= 2;

    const needleBare = qLower.replace(/[-#\s]/g, '');
    const matchedAuthorUserIds = peopleRows.map((m) => m.user?.id).filter(Boolean);

    const orClauses = [
      { displayId: { contains: q, mode: 'insensitive' } },
      { id: { contains: q, mode: 'insensitive' } },
      { displayIdAliases: { has: q } },
      { examType: { contains: q, mode: 'insensitive' } },
      { author: { is: { initials: { contains: q, mode: 'insensitive' } } } },
      ...(matchedTopics.length ? [{ topics: { hasSome: matchedTopics } }] : []),
      ...(semanticIds.length ? [{ id: { in: semanticIds } }] : []),
      ...(indexedIds.length ? [{ id: { in: indexedIds } }] : []),
    ];

    if (matchedAuthorUserIds.length > 0) {
      orClauses.push({ authorId: { in: matchedAuthorUserIds } });
    }

    // Support dashed and dashless spellings of alphanumeric problem IDs (e.g. TW0017 -> TW-0017)
    const idLike = String(q).trim().match(/^#?([A-Za-z]+)-?(\d+)$/);
    if (idLike) {
      const pfx = idLike[1].toUpperCase();
      const num = idLike[2];
      const spellings = [
        `${pfx}-${num}`,
        `${pfx}${num}`,
        `${pfx}-${num.padStart(4, '0')}`,
        `${pfx}${num.padStart(4, '0')}`,
      ];
      for (const s of spellings) {
        orClauses.push({ displayId: { equals: s, mode: 'insensitive' } });
        orClauses.push({ displayIdAliases: { has: s } });
      }
    }

    const problemWhere = {
      organizationId: orgId,
      OR: orClauses,
    };
    if (problemScope.length > 0) {
      problemWhere.AND = [{ OR: problemScope }];
    }

    const [problems, exams, contentCandidates, conversations] = await Promise.all([
      canQueryProblems
        ? prisma.problem.findMany({
            where: problemWhere,
            select: {
              id: true,
              authorId: true,
              displayId: true,
              topics: true,
              examType: true,
              stage: true,
              difficulty: true,
              eloRating: true,
              latex: true,
              latexCiphertext: true,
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
            take: 20,
            orderBy: { updatedAt: 'desc' },
          })
        : Promise.resolve([]),
      canSeeExams
        ? prisma.exam.findMany({
            where: { organizationId: orgId },
            select: {
              id: true,
              authorId: true,
              access: true,
              name: true,
              nameCiphertext: true,
              roundType: true,
              roundName: true,
              documentKind: true,
            },
            take: 250,
            orderBy: { createdAt: 'desc' },
          })
        : Promise.resolve([]),
      // Transitional only: a workspace with no index yet still searches.
      legacyScan
        ? prisma.problem.findMany({
            where: {
              organizationId: orgId,
              ...(problemScope.length > 0 ? { AND: [{ OR: problemScope }] } : {}),
            },
            select: {
              id: true,
              authorId: true,
              displayId: true,
              topics: true,
              examType: true,
              stage: true,
              difficulty: true,
              eloRating: true,
              latex: true,
              latexCiphertext: true,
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
            take: 250,
            orderBy: { updatedAt: 'desc' },
          })
        : Promise.resolve([]),
      prisma.discussionConversation.findMany({
        where: {
          organizationId: orgId,
          members: { some: { userId: req.userId } },
        },
        select: {
          id: true,
          title: true,
          titleCiphertext: true,
          isGroup: true,
          lastMessageAt: true,
          members: {
            select: {
              user: {
                select: {
                  id: true,
                  firstName: true,
                  firstNameCiphertext: true,
                  lastName: true,
                  lastNameCiphertext: true,
                  initials: true,
                },
              },
            },
          },
        },
        orderBy: { lastMessageAt: 'desc' },
        take: 50,
      }),
    ]);

    // Conversation search is membership-scoped: the query above can only read
    // conversations the signed-in user belongs to. Titles and member names are
    // matched; message bodies are not searchable here.
    const matchingConversations = (conversations || [])
      .map((conversation) => {
        const title = readEncrypted(
          conversation,
          'title',
          'titleCiphertext',
          conversation.title || ''
        ).trim();
        const others = conversation.members
          .filter((member) => member.user?.id !== req.userId)
          .map((member) => memberName(member))
          .filter(Boolean);
        const label = title || others.join(', ') || 'Conversation';
        const haystack = `${title} ${others.join(' ')}`.toLowerCase();
        if (!haystack.includes(qLower)) return null;
        return {
          id: conversation.id,
          title: label,
          isGroup: conversation.isGroup,
          memberCount: conversation.members.length,
          members: others.slice(0, 3),
          lastMessageAt: conversation.lastMessageAt,
        };
      })
      .filter(Boolean)
      .slice(0, 8);

    // Decrypt and match problem text in memory
    const tokens = qLower.split(/\s+/).filter(Boolean);
    const contentMatches = (contentCandidates || []).filter((p) => {
      const text = readEncrypted(p, 'latex', 'latexCiphertext', p.latex).toLowerCase();
      if (text.includes(qLower)) return true;
      const clean = text.replace(/[$[{}\]\\]/g, ' ').replace(/\s+/g, ' ');
      if (clean.includes(qLower)) return true;
      if (tokens.length > 1 && tokens.every((t) => text.includes(t) || clean.includes(t))) return true;
      return false;
    });

    const mergedProblems = new Map();
    for (const p of problems) mergedProblems.set(p.id, p);
    for (const p of contentMatches) {
      if (!mergedProblems.has(p.id)) mergedProblems.set(p.id, p);
    }

    const rankedProblems = [...mergedProblems.values()]
      .map((p) => ({ p, score: problemScore(p, qLower, needleBare) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 15)
      .map(({ p }) => p);

    const reviewedProblemIds = await submittedProblemIds(
      prisma,
      rankedProblems.map((p) => p.id),
      req.userId
    );
    res.json({
      problems: rankedProblems.map((p) =>
        redactProblemRow(
          {
            id: p.id,
            authorId: p.authorId,
            displayId: p.displayId,
            topics: p.topics,
            examType: p.examType,
            stage: p.stage,
            difficulty: p.difficulty,
            eloRating: p.eloRating,
            snippet: truncate(readEncrypted(p, 'latex', 'latexCiphertext', p.latex)),
            author: authorName(p.author),
          },
          { userId: req.userId, submittedProblemIds: reviewedProblemIds }
        )
      ),
      exams: exams
        .filter((e) =>
          canViewExam({
            exam: e,
            userId: req.userId,
            membership: req.activeMembership,
            organization,
          })
        )
        .filter((e) => {
          const name = readEncrypted(e, 'name', 'nameCiphertext', e.name || '');
          return [name, e.roundType || '', e.roundName || '', e.documentKind || ''].some((value) =>
            String(value).toLowerCase().includes(qLower)
          );
        })
        .slice(0, 8)
        .map((e) => ({
          id: e.id,
          name: readEncrypted(e, 'name', 'nameCiphertext', e.name || ''),
          roundType: e.roundType,
          roundName: e.roundName,
        })),
      topics: matchedTopics,
      conversations: matchingConversations,
      people: peopleRows.map((membership) => ({
        id: membership.user.id,
        name: memberName(membership),
        initials: membership.user.initials,
        role: membership.role,
      })),
      semantic: semanticConfigured,
      index: semanticConfigured
        ? 'semantic'
        : indexedIds.length
          ? 'tokens'
          : legacyScan
            ? 'legacy'
            : 'none',
    });
  } catch (error) {
    sendError(res, 500, 'SEARCH_FAILED', 'Search failed', error);
  }
});

export default router;
