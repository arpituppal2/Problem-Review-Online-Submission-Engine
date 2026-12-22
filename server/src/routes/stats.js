import express from 'express';
import { sendError } from '../lib/apiError.js';
import prisma, { privilegedDb } from '../lib/db.js';
import { authenticate } from '../middleware/auth.js';
import {
  publicScoutDailyBrief,
  scoutDailyBriefAllowed,
} from '../lib/scoutDailyBrief.js';
import { computeDisplayStatus } from '../lib/problemDisplayStatus.js';
import { canAdministerContent, getCurrentOrganization } from '../lib/organization.js';
import { getOrganizationManagementPolicy, pointsForStatus } from '../lib/managementPolicy.js';
import { classifyLeaderboardProblem, scoreLeaderboardRow } from '../lib/leaderboardScoring.js';
import { serializeFeedback, serializeUser } from '../lib/secureRecords.js';
import { readEncrypted } from '../lib/security.js';
import { canViewExam } from '../lib/examAccess.js';

const router = express.Router();

// T1/E7 — Director cockpit aggregate. One problem query + one exam query; the
// status strip and timeline are computed in a single pass (no per-card
// queries). Statuses resolve through the same computeDisplayStatus used
// everywhere else, so strip numbers always match the review/inventory
// surfaces.
router.get('/cockpit', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    if (!organization) {
      return sendError(res, 404, 'ORGANIZATION_NOT_FOUND', 'No active workspace.');
    }
    const managementPolicy = getOrganizationManagementPolicy(organization);

    // The workspace middleware already resolved this exact membership inside
    // the request's RLS transaction. Reusing it removes one remote round trip
    // per cockpit load; direct route tests without the middleware still fall
    // back to the query.
    const membership =
      req.activeMembership?.organizationId === organization.id
        ? req.activeMembership
        : await prisma.organizationMembership.findUnique({
            where: { userId_organizationId: { userId: req.userId, organizationId: organization.id } },
          });
    const canViewProblems =
      canAdministerContent(membership, organization) ||
      membership?.role === 'prose_manager' ||
      membership?.role === 'admin' ||
      Boolean(
        membership?.pageAccess?.inventory ||
        membership?.pageAccess?.feedback ||
        membership?.pageAccess?.write
      );

    const [problems, exams, pendingMemberships, assemblingExams, recentFeedbacks, recentRevisions, recentComments, recentExamEvents, pendingTestsolveInvites] = await Promise.all([
        canViewProblems
          ? prisma.problem.findMany({
              where: { organizationId: organization.id },
          select: {
            id: true,
            displayId: true,
            stage: true,
            archiveStatus: true,
            endorsements: true,
            eloRating: true,
            topics: true,
            difficulty: true,
            latexCiphertext: true,
            createdAt: true,
            authorId: true,
            author: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                firstNameCiphertext: true,
                lastNameCiphertext: true,
              },
            },
            officialPlacements: { select: { id: true } },
            feedbacks: {
              select: {
                id: true,
                resolved: true,
                isEndorsement: true,
                feedback: true,
                feedbackCiphertext: true,
                createdAt: true,
                user: {
                  select: { firstName: true, lastName: true, firstNameCiphertext: true, lastNameCiphertext: true },
                },
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        }).catch(async (err) => {
          if (err?.code === 'P2022' || err?.message?.includes('eloRating')) {
            return prisma.problem.findMany({
              where: { organizationId: organization.id },
              select: {
                id: true,
                displayId: true,
                stage: true,
                archiveStatus: true,
                endorsements: true,
                topics: true,
                difficulty: true,
                latexCiphertext: true,
                createdAt: true,
                authorId: true,
                author: {
                  select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                    firstNameCiphertext: true,
                    lastNameCiphertext: true,
                  },
                },
                officialPlacements: { select: { id: true } },
                feedbacks: {
                  select: {
                    id: true,
                    resolved: true,
                    isEndorsement: true,
                    feedback: true,
                    feedbackCiphertext: true,
                    createdAt: true,
                    user: {
                      select: { firstName: true, lastName: true, firstNameCiphertext: true, lastNameCiphertext: true },
                    },
                  },
                },
              },
              orderBy: { createdAt: 'desc' },
            });
          }
          throw err;
        })
      : Promise.resolve([]),
        prisma.exam.findMany({
          where: { organizationId: organization.id },
          select: { id: true, authorId: true, access: true, isLocked: true, publishedAt: true, createdAt: true },
        }),
        // Cockpit v2: the attention queue — what needs the director right now.
        prisma.organizationMembership.count({
          where: { organizationId: organization.id, status: 'pending' },
        }),
        prisma.exam.findMany({
          where: { organizationId: organization.id, isLocked: false, publishedAt: null },
          select: {
            id: true,
            authorId: true,
            access: true,
            name: true,
            nameCiphertext: true,
            sections: true,
            examProblemAssignments: { select: { id: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 12,
        }),
        canViewProblems
          ? prisma.feedback.findMany({
              where: { problem: { organizationId: organization.id } },
              select: {
                id: true,
                isEndorsement: true,
                createdAt: true,
                problemId: true,
                user: {
                  select: { id: true, firstName: true, lastName: true, firstNameCiphertext: true, lastNameCiphertext: true },
                },
                problem: { select: { id: true, displayId: true } },
              },
              orderBy: { createdAt: 'desc' },
              take: 20,
            })
          : Promise.resolve([]),
        canViewProblems
          ? prisma.problemRevision.findMany({
              where: { problem: { organizationId: organization.id } },
              select: {
                id: true,
                createdAt: true,
                problemId: true,
                changes: true,
                user: {
                  select: { id: true, firstName: true, lastName: true, firstNameCiphertext: true, lastNameCiphertext: true },
                },
                problem: { select: { id: true, displayId: true } },
              },
              orderBy: { createdAt: 'desc' },
              take: 20,
            })
          : Promise.resolve([]),
        canViewProblems
          ? prisma.problemComment.findMany({
              where: { problem: { organizationId: organization.id } },
              select: {
                id: true,
                createdAt: true,
                problemId: true,
                user: {
                  select: { id: true, firstName: true, lastName: true, firstNameCiphertext: true, lastNameCiphertext: true },
                },
                problem: { select: { id: true, displayId: true } },
              },
              orderBy: { createdAt: 'desc' },
              take: 20,
            })
          : Promise.resolve([]),
        // Exam lifecycle transitions (publishes, submissions, archival) —
        // without this, shipping an exam leaves no trace in recent activity.
        prisma.examRevision.findMany({
          where: { exam: { organizationId: organization.id } },
          select: {
            id: true,
            createdAt: true,
            examId: true,
            userId: true,
            changes: true,
            user: {
              select: { id: true, firstName: true, lastName: true, firstNameCiphertext: true, lastNameCiphertext: true },
            },
            exam: { select: { id: true, authorId: true, access: true, name: true, nameCiphertext: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 20,
        }),
        // A test-solve is finished when the member submits a session, not when
        // they merely open the paper. Until then it stays a Dashboard task.
        prisma.testsolveInvite
          .findMany({
            where: {
              organizationId: organization.id,
              userId: req.userId,
              exam: {
                organizationId: organization.id,
                isLocked: true,
                testsolveStatus: 'active',
                testsolveSessions: {
                  none: { userId: req.userId, submittedAt: { not: null } },
                },
              },
            },
            select: {
              id: true,
              createdAt: true,
              exam: {
                select: {
                  id: true,
                  name: true,
                  nameCiphertext: true,
                  timeLimit: true,
                  testsolvePassword: true,
                  testsolvePasswordCiphertext: true,
                },
              },
            },
            orderBy: { createdAt: 'desc' },
            take: 5,
          })
          .catch(() => []),
      ]);

    // Personal history: what this member did, not what the workspace did.
    // Sessions live in their own table, so testsolving needs one more read.
    const myTestsolves = canViewProblems
      ? await prisma.testsolveSession
          .findMany({
            where: { userId: req.userId, exam: { organizationId: organization.id } },
            select: {
              id: true,
              examId: true,
              createdAt: true,
              submittedAt: true,
              exam: { select: { id: true, name: true, nameCiphertext: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 20,
          })
          .catch(() => [])
      : [];

    // A reviewer's own filed feedback or attempt is not review work, even when the
    // problem still sits in a needs-review stage for everyone else.
    const [reviewedFeedbacks, myReviewAttempts, orgReviewAttempts] = await Promise.all([
      canViewProblems
        ? prisma.feedback.findMany({
            where: { userId: req.userId, problem: { organizationId: organization.id } },
            select: { problemId: true },
          }).catch(() => [])
        : [],
      canViewProblems
        ? prisma.reviewAttempt.findMany({
            where: { userId: req.userId, organizationId: organization.id },
            select: { problemId: true },
          }).catch(() => [])
        : [],
      canViewProblems
        ? prisma.reviewAttempt.findMany({
            where: { organizationId: organization.id },
            select: { problemId: true },
          }).catch(() => [])
        : [],
    ]);
    const reviewedProblemIds = new Set([
      ...reviewedFeedbacks.map((row) => row.problemId),
      ...myReviewAttempts.map((row) => row.problemId),
    ]);
    const attemptedProblemIds = new Set(orgReviewAttempts.map((row) => row.problemId));

    // ── Status strip: single pass over problems ──
    let written = 0;
    let inReview = 0;
    let endorsed = 0;
    let idea = 0;
    let archived = 0;
    const monthBuckets = new Map(); // `${yyyy-mm}` -> { written, inReview, endorsed }
    const bucketFor = (date) => {
      const d = new Date(date);
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    };
    const touchBucket = (key) => {
      if (!monthBuckets.has(key)) monthBuckets.set(key, { written: 0, inReview: 0, endorsed: 0 });
      return monthBuckets.get(key);
    };

    const reviewQueue = [];
    const needsReview = [];
    const myProblems = [];
    const recentActivity = [];
    const historyItems = [];

    for (const problem of problems) {
      const status = computeDisplayStatus(problem, managementPolicy.statusRules);
      if (status === 'Archived') {
        archived += 1;
        continue;
      }
      written += 1;
      const bucket = touchBucket(bucketFor(problem.createdAt));
      bucket.written += 1;
      if (status === 'Endorsed' || status === 'Hall of Fame') {
        endorsed += 1;
        bucket.endorsed += 1;
      } else if (status === 'Needs Review') {
        inReview += 1;
        bucket.inReview += 1;
      } else {
        idea += 1;
      }

      const safeAuthor = serializeUser(problem.author);
      const authorName =
        `${safeAuthor?.firstName || ''} ${safeAuthor?.lastName || ''}`.trim() || 'Anonymous';
      // Renderers clip the row themselves. Truncating raw LaTeX here can cut
      // through `\(…\)` or `\[…\]`, leaving the client with an unclosed
      // expression it can only show as source.
      const latexSnippet = readEncrypted(problem, 'latex', 'latexCiphertext', '');

      // 1. Needs Review: problems authored by current user where changes/feedback are requested
      if (problem.authorId === req.userId && status === 'Needs Review' && needsReview.length < 8) {
        const unresolved = (problem.feedbacks || []).filter((f) => !f.resolved && !f.isEndorsement);
        const lastFb = unresolved[0] || (problem.feedbacks || [])[0];
        const fbAuthor = lastFb ? serializeUser(lastFb.user) : null;
        const safeFeedback = lastFb ? serializeFeedback(lastFb) : null;
        needsReview.push({
          id: problem.id,
          displayId: problem.displayId || `#${problem.id.slice(0, 6)}`,
          latex: latexSnippet,
          status,
          topics: problem.topics || [],
          difficulty: problem.difficulty || problem.quality || 5,
          quality: problem.difficulty || problem.quality || 5,
          eloRating: problem.eloRating ?? null,
          feedbacksCount: problem.feedbacks?.length || 0,
          unresolvedCount: unresolved.length,
          feedbackId: lastFb?.id || null,
          lastFeedback: safeFeedback?.feedback || null,
          lastFeedbackAuthorId: fbAuthor?.id || lastFb?.userId || null,
          lastFeedbackAuthor: fbAuthor
            ? `${fbAuthor.firstName || ''} ${fbAuthor.lastName || ''}`.trim() || 'Reviewer'
            : 'Reviewer',
          lastFeedbackAt: lastFb?.createdAt || problem.createdAt,
          createdAt: problem.createdAt,
        });
      }

      // 2. Review Queue: problems by others needing review — not already
      // reviewed by anyone or by me, not endorsed, not resolved, and not archived.
      const hasAnyReview =
        (problem.feedbacks?.length || 0) > 0 ||
        (problem.endorsements || 0) > 0 ||
        attemptedProblemIds.has(problem.id);

      if (
        problem.authorId !== req.userId &&
        !reviewedProblemIds.has(problem.id) &&
        !hasAnyReview &&
        status !== 'Needs Review' &&
        status !== 'Endorsed' &&
        status !== 'Resolved' &&
        status !== 'Archived' &&
        status !== 'Hall of Fame' &&
        reviewQueue.length < 8
      ) {
        reviewQueue.push({
          id: problem.id,
          displayId: problem.displayId || `#${problem.id.slice(0, 6)}`,
          latex: latexSnippet,
          authorName,
          authorId: problem.authorId,
          topics: problem.topics || [],
          difficulty: problem.difficulty || problem.quality || 5,
          quality: problem.difficulty || problem.quality || 5,
          eloRating: problem.eloRating ?? null,
          endorsements: problem.endorsements || 0,
          feedbacksCount: problem.feedbacks?.length || 0,
          createdAt: problem.createdAt,
        });
      }

      // 3. My Problems: problems authored by current user
      if (problem.authorId === req.userId && myProblems.length < 8) {
        const unresolved = (problem.feedbacks || []).filter((f) => !f.resolved);
        myProblems.push({
          id: problem.id,
          displayId: problem.displayId || `#${problem.id.slice(0, 6)}`,
          latex: latexSnippet,
          status,
          topics: problem.topics || [],
          difficulty: problem.difficulty || problem.quality || 5,
          quality: problem.difficulty || problem.quality || 5,
          feedbacksCount: problem.feedbacks?.length || 0,
          unresolvedCount: unresolved.length,
          lastFeedback: unresolved[0]?.feedback?.slice(0, 100) || null,
          createdAt: problem.createdAt,
        });
      }

    }
 
    // ── Unified Recent Activity: submissions, reviews/endorsements, revisions, comments ──
    const activityItems = [];

    // 1. Submissions (recent problems written)
    for (const prob of (problems || []).slice(0, 20)) {
      const author = serializeUser(prob.author);
      const authorName = `${author?.firstName || ''} ${author?.lastName || ''}`.trim() || 'Teammate';
      const displayId = prob.displayId || `#${prob.id.slice(0, 6)}`;
      activityItems.push({
        id: `submission-${prob.id}`,
        type: 'submission',
        problemId: prob.id,
        displayId,
        userId: author?.id || prob.authorId || null,
        userName: authorName,
        description: `${authorName} wrote ${displayId}`,
        createdAt: prob.createdAt,
      });
      if (prob.authorId === req.userId) {
        historyItems.push({
          id: `you-submission-${prob.id}`,
          type: 'submission',
          problemId: prob.id,
          displayId,
          description: `You wrote ${displayId}`,
          createdAt: prob.createdAt,
        });
      }
    }

    // 2. Feedbacks & endorsements
    for (const fb of (recentFeedbacks || [])) {
      const fbAuthor = serializeUser(fb.user);
      const userName = `${fbAuthor?.firstName || ''} ${fbAuthor?.lastName || ''}`.trim() || 'Teammate';
      const displayId = fb.problem?.displayId || (fb.problemId ? `#${fb.problemId.slice(0, 6)}` : 'a problem');
      const verb = fb.isEndorsement ? 'endorsed' : 'reviewed';
      activityItems.push({
        id: fb.id,
        type: fb.isEndorsement ? 'endorsement' : 'feedback',
        problemId: fb.problemId,
        displayId,
        userId: fbAuthor?.id || null,
        userName,
        description: `${userName} ${verb} ${displayId}`,
        createdAt: fb.createdAt,
      });
      if (fb.user?.id === req.userId) {
        historyItems.push({
          id: `you-${fb.id}`,
          type: fb.isEndorsement ? 'endorsement' : 'feedback',
          problemId: fb.problemId,
          displayId,
          description: `You ${verb} ${displayId}`,
          createdAt: fb.createdAt,
        });
      }
    }

    // 3. Revisions (problem updates/edits)
    for (const rev of (recentRevisions || [])) {
      const revUser = serializeUser(rev.user);
      const userName = `${revUser?.firstName || ''} ${revUser?.lastName || ''}`.trim() || 'Teammate';
      const displayId = rev.problem?.displayId || (rev.problemId ? `#${rev.problemId.slice(0, 6)}` : 'a problem');
      const scoutAssisted = rev.changes?._meta?.scoutAssisted === true;
      activityItems.push({
        id: rev.id,
        type: 'revision',
        problemId: rev.problemId,
        displayId,
        userId: revUser?.id || null,
        userName,
        description: `${userName} updated ${displayId}${scoutAssisted ? ' with Scout’s help' : ''}`,
        createdAt: rev.createdAt,
      });
      if (rev.user?.id === req.userId) {
        historyItems.push({
          id: `you-${rev.id}`,
          type: 'revision',
          problemId: rev.problemId,
          displayId,
          description: `You edited ${displayId}${scoutAssisted ? ' with Scout’s help' : ''}`,
          createdAt: rev.createdAt,
        });
      }
    }

    // 4. Comments
    for (const com of (recentComments || [])) {
      const comUser = serializeUser(com.user);
      const userName = `${comUser?.firstName || ''} ${comUser?.lastName || ''}`.trim() || 'Teammate';
      const displayId = com.problem?.displayId || (com.problemId ? `#${com.problemId.slice(0, 6)}` : 'a problem');
      activityItems.push({
        id: com.id,
        type: 'comment',
        problemId: com.problemId,
        displayId,
        userId: comUser?.id || null,
        userName,
        description: `${userName} commented on ${displayId}`,
        createdAt: com.createdAt,
      });
      if (com.user?.id === req.userId) {
        historyItems.push({
          id: `you-${com.id}`,
          type: 'comment',
          problemId: com.problemId,
          displayId,
          description: `You commented on ${displayId}`,
          createdAt: com.createdAt,
        });
      }
    }

    // 5. Exam lifecycle (publishes and other transitions)
    const visibleExamEvents = (recentExamEvents || []).filter((rev) =>
      canViewExam({
        exam: rev.exam,
        userId: req.userId,
        membership,
        organization,
      })
    );
    for (const rev of visibleExamEvents) {
      const change = rev.changes?.lifecycle || null;
      if (!change?.new) continue;
      const revUser = serializeUser(rev.user);
      const userName = `${revUser?.firstName || ''} ${revUser?.lastName || ''}`.trim() || 'Teammate';
      const examName = readEncrypted(rev.exam, 'name', 'nameCiphertext') || 'An exam';
      const published = change.new === 'Published';
      activityItems.push({
        id: rev.id,
        type: published ? 'exam_published' : 'exam_lifecycle',
        examId: rev.examId,
        examName,
        userId: revUser?.id || rev.userId || null,
        userName,
        description: published
          ? `${userName} published ${examName}`
          : `${userName} moved ${examName} to ${change.new}`,
        createdAt: rev.createdAt,
      });
      if (rev.userId === req.userId) {
        historyItems.push({
          id: `you-${rev.id}`,
          type: published ? 'exam_published' : 'exam_lifecycle',
          examId: rev.examId,
          description: published
            ? `You published ${examName}`
            : `You moved ${examName} to ${change.new}`,
          createdAt: rev.createdAt,
        });
      }
    }

    for (const session of myTestsolves) {
      const examName = readEncrypted(session.exam, 'name', 'nameCiphertext') || 'an exam';
      historyItems.push({
        id: `you-testsolve-${session.id}`,
        type: 'testsolve',
        examId: session.examId,
        description: `You testsolved “${examName}”`,
        createdAt: session.submittedAt || session.createdAt,
      });
    }
    historyItems.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    // Sort all events by createdAt descending and slice top 20
    recentActivity.push(
      ...activityItems
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, 20)
    );

    // Private Power Rounds must not surface in counts, the assembling queue, or
    // search results for managers who are not on their access list.
    const visibleExams = exams.filter((exam) =>
      canViewExam({
        exam,
        userId: req.userId,
        membership,
        organization,
      })
    );
    const visibleAssemblingExams = assemblingExams.filter((exam) =>
      canViewExam({
        exam,
        userId: req.userId,
        membership,
        organization,
      })
    );
    const examsAssembling = visibleExams.filter((e) => !e.isLocked && !e.publishedAt).length;

    // ── Timeline: five lanes, month ticks, "now" = current month ──
    const months = Array.from(monthBuckets.keys()).sort();
    const nowKey = bucketFor(new Date());
    if (months.length === 0) months.push(nowKey);
    if (!months.includes(nowKey)) {
      months.push(nowKey);
      months.sort();
    }
    const timeline = months.map((key) => ({
      month: key,
      now: key === nowKey,
      written: monthBuckets.get(key)?.written || 0,
      inReview: monthBuckets.get(key)?.inReview || 0,
      endorsed: monthBuckets.get(key)?.endorsed || 0,
    }));

    // ── Writer counts: who wrote what (leaderboard strip) ──
    const authorIds = Array.from(new Set(problems.map((p) => p.authorId)));
    const authorMemberships = authorIds.length
      ? await prisma.organizationMembership.findMany({
          where: { organizationId: organization.id, userId: { in: authorIds } },
          select: { userId: true, badge: true, badgeColor: true },
        })
      : [];
    const membershipByUser = new Map(authorMemberships.map((m) => [m.userId, m]));
    const writerMap = new Map();
    for (const problem of problems) {
      const status = computeDisplayStatus(problem, managementPolicy.statusRules);
      if (status === 'Archived') continue;
      const safeAuthor = serializeUser(problem.author);
      if (!writerMap.has(problem.authorId)) {
        const membership = membershipByUser.get(problem.authorId) || {};
        writerMap.set(problem.authorId, {
          wrote: 0,
          reviewed: 0,
          endorsed: 0,
          name: `${safeAuthor?.firstName || ''} ${safeAuthor?.lastName || ''}`.trim() || 'Anonymous',
          badge: membership.badge || null,
          badgeColor: membership.badgeColor || null,
        });
      }
      const entry = writerMap.get(problem.authorId);
      entry.wrote += 1;
      if (status === 'Endorsed' || status === 'Hall of Fame') entry.endorsed += 1;
      entry.reviewed += problem.feedbacks?.length || 0;
    }

    // ── Attention queue: actionable items with ids/names the cockpit links to ──
    const readExamName = (e) => readEncrypted(e, 'name', 'nameCiphertext') || 'Untitled exam';
    const testsolveInvites = pendingTestsolveInvites.map((invite) => ({
      id: invite.id,
      examId: invite.exam.id,
      examName: readEncrypted(invite.exam, 'name', 'nameCiphertext') || 'Test-solve',
      timeLimit: invite.exam.timeLimit || 60,
      password: readEncrypted(invite.exam, 'testsolvePassword', 'testsolvePasswordCiphertext') || '',
      createdAt: invite.createdAt,
    }));
    const attention = {
      awaitingReview: inReview,
      pendingMembers: pendingMemberships,
      assembling: visibleAssemblingExams.map((e) => {
        const slots = Array.isArray(e.sections)
          ? e.sections.reduce((n, s) => n + (Number(s?.slotCount) || 0), 0)
          : 0;
        return {
          id: e.id,
          name: readExamName(e),
          filled: e.examProblemAssignments.length,
          total: slots,
        };
      }),
    };

    // ── Friendly Rivalry: Top reviewers this week ──
    const oneWeekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const weeklyReviewersMap = new Map();
    for (const fb of (recentFeedbacks || [])) {
      if (new Date(fb.createdAt) >= oneWeekAgo && fb.user) {
        const u = serializeUser(fb.user);
        const name = `${u?.firstName || ''} ${u?.lastName || ''}`.trim() || 'Anonymous';
        const uid = fb.user.id || fb.userId;
        const cur = weeklyReviewersMap.get(uid) || { userId: uid, name, count: 0, endorsements: 0 };
        cur.count += 1;
        if (fb.isEndorsement) cur.endorsements += 1;
        weeklyReviewersMap.set(uid, cur);
      }
    }
    const topReviewersThisWeek = Array.from(weeklyReviewersMap.values())
      .sort((a, b) => b.count - a.count || b.endorsements - a.endorsements)
      .slice(0, 5);

    // Scout Daily Brief: opt-in, private, at most one rebuild per 24 hours.
    // Reads never build a brief inside the request; when none is waiting, the
    // card offers Generate now and the background sweep or that action writes
    // the next brief. A failure never blocks the cockpit.
    let dailyBrief = null;
    let dailyBriefEnabled = false;
    try {
      const prefRow = await prisma.user.findUnique({
        where: { id: req.userId },
        select: { preferences: true },
      });
      const preferences = prefRow?.preferences;
      dailyBriefEnabled = scoutDailyBriefAllowed(preferences);
      dailyBrief = publicScoutDailyBrief(preferences, {
        organizationId: organization.id,
      });
    } catch (error) {
      console.warn('Daily Brief read skipped:', error?.message || error);
    }

    res.json({
      syncedAt: new Date().toISOString(),
      dailyBrief,
      dailyBriefEnabled,
      strip: {
        written,
        inReview,
        endorsed,
        idea,
        archived,
        examsAssembling,
        totalExams: visibleExams.length,
      },
      attention,
      testsolveInvites,
      needsReview,
      reviewQueue,
      myProblems,
      recentActivity,
      history: historyItems.slice(0, 60),
      timeline,
      topReviewersThisWeek,
      topEndorsersThisWeek: topReviewersThisWeek,
      currentUserElo: {
        solverElo: req.user?.solverElo ?? 1500,
        authorElo: req.user?.authorElo ?? 1500,
        combinedElo: Math.round(((req.user?.solverElo ?? 1500) + (req.user?.authorElo ?? 1500)) / 2),
      },
      writers: Array.from(writerMap.entries())
        .map(([authorId, counts]) => ({ authorId, ...counts }))
        .sort((a, b) => b.wrote - a.wrote)
        .slice(0, 20),
    });
  } catch (error) {
    console.error('Cockpit stats error:', error);
    sendError(res, 500, 'COCKPIT_STATS_FAILED', 'Failed to load cockpit stats.');
  }
});

// Season window as a Prisma createdAt filter, or null for all-time.
// A season counts work *created* inside [start, end]; a problem's live
// status still decides its points, so late endorsements can move season
// scores after the window closes.
function seasonWindow(policy, currentOnly) {
  if (!currentOnly) return null;
  const { start, end } = policy?.season || {};
  if (!start && !end) return null;
  const filter = {};
  if (start) filter.gte = new Date(`${start}T00:00:00.000Z`);
  if (end) filter.lte = new Date(`${end}T23:59:59.999Z`);
  return filter;
}

const classifyProblem = (problem, policy) => classifyLeaderboardProblem(problem, policy);

// Leaderboard
// ?season=current scores only work inside the workspace season window
// (settings → Review rules). Defaults to all-time; with no season dates
// configured, ?season=current behaves exactly like all-time.
router.get('/leaderboard', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const managementPolicy = getOrganizationManagementPolicy(organization);
    const seasonRange = seasonWindow(managementPolicy, req.query.season === 'current');
    // Only include approved members of THIS workspace. Previously this loaded
    // every user in the system, leaking names/initials from other orgs onto the
    // board and padding it with zero-score rows ("nobody actually here" noise).
    const users = await prisma.user.findMany({
      where: {
        organizationMemberships: {
          some: { organizationId: organization.id, status: 'approved' },
        },
      },
      include: {
        organizationMemberships: {
          where: { organizationId: organization.id },
          select: { badge: true, badgeColor: true },
        },
        problems: {
          where: { organizationId: organization.id, ...(seasonRange ? { createdAt: seasonRange } : {}) },
          include: {
            feedbacks: true,
            officialPlacements: { select: { id: true } },
          },
        },
        feedbacks: {
          where: {
            problem: { organizationId: organization.id },
            ...(seasonRange ? { createdAt: seasonRange } : {}),
          },
          select: {
            id: true,
            problemId: true,
            isEndorsement: true,
            resolved: true,
            createdAt: true,
          },
        },
      },
    });
    const leaderboard = users.map((user) => {
      const safeUser = serializeUser(user);
      // W: commemorative badge + username color from this org's membership.
      const membership = user.organizationMemberships?.[0] || {};
      const uniqueFeedbacks = Array.from(new Map(user.feedbacks.map((f) => [f.id, f])).values());
      const reviewsGiven = uniqueFeedbacks.length;
      const scored = scoreLeaderboardRow({
        problems: user.problems,
        reviewsGiven,
        policy: managementPolicy,
      });
      return {
        userId: user.id,
        author: `${safeUser.firstName} ${safeUser.lastName}`,
        initials: user.initials,
        badge: membership.badge || null,
        badgeColor: membership.badgeColor || null,
        badges: scored.badges,
        score: scored.score,
        totalProblems: scored.totalProblems,
        reviewsGiven,
      };
    });
    leaderboard.sort((a, b) => b.score - a.score);
    res.json({ leaderboard, managementPolicy });
  } catch (error) {
    console.error('Leaderboard error:', error);
    sendError(res, 500, 'FAILED_TO_FETCH_LEADERBOARD', 'Failed to fetch leaderboard');
  }
});

// Single user stats — same logic as leaderboard, plus rank
router.get('/user/:id', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const managementPolicy = getOrganizationManagementPolicy(organization);
    const seasonRange = seasonWindow(managementPolicy, req.query.season === 'current');
    // Approved members plus anyone who authored org content (orphan authors
    // after email/membership drift still need a rankable profile).
    const users = await prisma.user.findMany({
      where: {
        OR: [
          {
            organizationMemberships: {
              some: { organizationId: organization.id, status: 'approved' },
            },
          },
          {
            id: req.params.id,
            problems: { some: { organizationId: organization.id } },
          },
        ],
      },
      include: {
        problems: {
          where: { organizationId: organization.id, ...(seasonRange ? { createdAt: seasonRange } : {}) },
          include: { feedbacks: true, officialPlacements: { select: { id: true } } },
        },
        feedbacks: {
          where: {
            problem: { organizationId: organization.id },
            ...(seasonRange ? { createdAt: seasonRange } : {}),
          },
          select: { id: true, problemId: true, isEndorsement: true, resolved: true, createdAt: true },
        },
      },
    });

    const scores = users.map((user) => {
      const badges = { hallOfFame: 0, endorsed: 0, idea: 0, needsReview: 0, resolved: 0 };
      let score = 0;
      user.problems.forEach((p) => {
        const { category, points } = classifyProblem(p, managementPolicy);
        if (category === 'archived') return;
        score += points;
        if (badges[category] !== undefined) badges[category] = (badges[category] || 0) + 1;
      });
      const uniqueFeedbacks = Array.from(new Map(user.feedbacks.map((f) => [f.id, f])).values());
      const reviewsGiven = uniqueFeedbacks.length;
      score += reviewsGiven * managementPolicy.leaderboardPoints.reviewGiven;
      score = Math.round(score * 100) / 100;
      return {
        userId: user.id,
        badges,
        score,
        totalProblems: user.problems.filter(
          (p) => classifyProblem(p, managementPolicy).category !== 'archived'
        ).length,
        reviewsGiven,
      };
    });

    scores.sort((a, b) => b.score - a.score);
    let entry = scores.find((s) => s.userId === req.params.id);
    if (!entry) {
      // Empty profile shell so author links never 404 as "User not found".
      entry = {
        userId: req.params.id,
        badges: { hallOfFame: 0, endorsed: 0, idea: 0, needsReview: 0, resolved: 0 },
        score: 0,
        totalProblems: 0,
        reviewsGiven: 0,
      };
      scores.push(entry);
    }

    const rank = scores.findIndex((s) => s.userId === req.params.id) + 1;
    res.json({ ...entry, rank, total: scores.filter((s) => s.score > 0).length, managementPolicy });
  } catch (error) {
    console.error('User stats error:', error);
    sendError(res, 500, 'FAILED_TO_FETCH_USER_STATS', 'Failed to fetch user stats');
  }
});

// Dashboard stats (for current user)
router.get('/dashboard', authenticate, async (req, res) => {
  try {
    const organization = await getCurrentOrganization(prisma, req.userId);
    const managementPolicy = getOrganizationManagementPolicy(organization);
    const problems = await prisma.problem.findMany({
      where: { authorId: req.userId, organizationId: organization.id },
      include: { feedbacks: true, officialPlacements: { select: { id: true } } },
    });
    const topicCounts = {};
    const stageCounts = { 'Hall of Fame': 0, Idea: 0, 'Needs Review': 0, Endorsed: 0, Resolved: 0 };
    let totalEndorsements = 0;
    problems.forEach((p) => {
      const { category } = classifyProblem(p, managementPolicy);
      if (category === 'archived') return;
      p.topics.forEach((t) => {
        topicCounts[t] = (topicCounts[t] || 0) + 1;
      });
      if (category === 'hallOfFame') stageCounts['Hall of Fame'] = (stageCounts['Hall of Fame'] || 0) + 1;
      else if (category === 'needsReview')
        stageCounts['Needs Review'] = (stageCounts['Needs Review'] || 0) + 1;
      else if (category === 'endorsed') stageCounts['Endorsed'] = (stageCounts['Endorsed'] || 0) + 1;
      else if (category === 'resolved') stageCounts['Resolved'] = (stageCounts['Resolved'] || 0) + 1;
      else stageCounts['Idea'] = (stageCounts['Idea'] || 0) + 1;
      totalEndorsements += p.endorsements || 0;
    });
    res.json({
      totalProblems: problems.filter((p) => classifyProblem(p, managementPolicy).category !== 'archived')
        .length,
      totalEndorsements,
      topicCounts,
      stageCounts,
    });
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_FETCH_DASHBOARD_STATS', 'Failed to fetch dashboard stats');
  }
});

export default router;
