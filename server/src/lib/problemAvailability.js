// Problem has no publishedAt column (Exam / OfficialPlacement do). Filtering
// publishedAt here throws PrismaClientValidationError on every reviewable query.
export const ACTIVE_WORK_PROBLEM_WHERE = {
  stage: { notIn: ['Archived', 'Hall of Fame', 'Published'] },
  archiveStatus: 'Active',
  officialPlacements: { none: {} },
};

export const isActiveWorkProblem = (problem) => {
  if (!problem) return false;
  if (['Archived', 'Hall of Fame', 'Published'].includes(problem.stage)) return false;
  if ((problem.archiveStatus || 'Active') !== 'Active') return false;
  if (Array.isArray(problem.officialPlacements) && problem.officialPlacements.length > 0) return false;
  if (problem.publishedAt || problem.isPublished) return false;
  if (
    Array.isArray(problem.examProblemAssignments) &&
    problem.examProblemAssignments.some((epa) => epa.exam?.lifecycle === 'Published' || epa.exam?.publishedAt)
  ) {
    return false;
  }
  return true;
};
