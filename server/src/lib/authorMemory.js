/**
 * Author Memory & Mathematical Pedigree Engine.
 * Retrieves an author's previous drafts, topics, solve rates, and reviewer feedback
 * to construct a personalized authorial dossier for SCOUT.
 *
 * SCOUT uses this to evaluate whether the author is continuing an existing motif,
 * repeating prior blindspots, or maturing their Olympiad formulation.
 */

import { readEncrypted } from './security.js';

/**
 * Builds an author dossier from the PostgreSQL database using Prisma.
 */
export async function buildAuthorDossier({
  prisma,
  organizationId = null,
  authorId = null,
  excludeProblemId = null,
} = {}) {
  if (!prisma || !authorId) {
    return {
      dossierText: 'No author history available (first problem or anonymous author).',
      priorCount: 0,
      topicsDistribution: {},
    };
  }

  try {
    const problems = await prisma.problem.findMany({
      where: {
        authorId,
        ...(organizationId ? { organizationId } : {}),
        ...(excludeProblemId ? { id: { not: excludeProblemId } } : {}),
      },
      select: {
        id: true,
        displayId: true,
        latex: true,
        latexCiphertext: true,
        solution: true,
        solutionCiphertext: true,
        topics: true,
        difficulty: true,
        stage: true,
        eloRating: true,
        suggestedTags: true,
        createdAt: true,
        feedbacks: {
          select: {
            feedback: true,
            feedbackCiphertext: true,
            isCorrect: true,
          },
          take: 2,
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 5,
    });

    return formatDossierFromProblems(problems);
  } catch (err) {
    console.warn('[AuthorMemory] Failed to query author history:', err.message);
    return {
      dossierText: 'Author history lookup bypassed.',
      priorCount: 0,
      topicsDistribution: {},
    };
  }
}

/**
 * Builds an author dossier from in-memory demo state for local demo mode.
 */
export function buildDemoAuthorDossier(problems = [], excludeProblemId = null) {
  const filtered = problems.filter((p) => p.id !== excludeProblemId && p.displayId !== excludeProblemId);
  return formatDossierFromProblems(filtered.slice(0, 5));
}

/**
 * Formats an array of problem objects into a structured dossier text block.
 */
function formatDossierFromProblems(problems = []) {
  if (!problems || problems.length === 0) {
    return {
      dossierText: 'First recorded problem submission by this author in this tournament bank. Establish foundational baseline and calibrate mathematical voice.',
      priorCount: 0,
      topicsDistribution: {},
    };
  }

  const topicsCount = {};
  const entries = problems.map((p, idx) => {
    const topics = Array.isArray(p.topics) ? p.topics : [];
    for (const t of topics) {
      topicsCount[t] = (topicsCount[t] || 0) + 1;
    }

    const latexSnippet = readEncrypted(p, 'latex', 'latexCiphertext', '')
      .slice(0, 140)
      .replace(/\s+/g, ' ')
      .trim();
    const feedbackSnippets = (p.feedbacks || [])
      .map((f) => readEncrypted(f, 'feedback', 'feedbackCiphertext', ''))
      .filter(Boolean)
      .map((f) => `"${f.slice(0, 100).replace(/\s+/g, ' ')}"`)
      .join('; ');

    return `Draft ${idx + 1} [${p.displayId || 'Problem'} | Stage: ${p.stage || 'Draft'} | ELO: ${p.eloRating || 1500} | Topics: ${topics.join(', ') || 'General'}]:
  - Formulation: "${latexSnippet}..."
  ${feedbackSnippets ? `- Historical Reviewer Feedback: ${feedbackSnippets}` : '- No prior reviewer feedback recorded'}`;
  });

  const dominantTopics = Object.entries(topicsCount)
    .sort((a, b) => b[1] - a[1])
    .map(([topic, count]) => `${topic} (${count})`)
    .join(', ');

  const dossierText = `AUTHORIAL DOSSIER (${problems.length} past problems on record):
Author Portfolio Profile: Dominant areas: ${dominantTopics || 'Varied'}.
Recent Submissions:
${entries.join('\n')}`;

  return {
    dossierText,
    priorCount: problems.length,
    topicsDistribution: topicsCount,
  };
}

export default {
  buildAuthorDossier,
  buildDemoAuthorDossier,
};
