/*
  Which item a reviewer gets next.

  Two asks share one candidate set:

    • the queue        fewest reviews first, then oldest — a work order
    • Random           a uniform draw over the same pool

  The two used to be the same code path: Random called the queue endpoint, so
  it returned the identical item every time and the control looked broken.
  Pulling the choice rule out of the route also makes it testable without a
  database, which matters because the ordering is domain logic, not routing.

  `exclude` holds ids that must not come back — in practice the item already on
  screen, so two consecutive draws cannot be the same problem.

  `stageOf` (optional) maps a problem to its display status. When present, the
  random draw is stage-prioritized: it exhausts every Idea, then Needs Review,
  then Endorsed, drawing uniformly within the topmost non-empty tier — an
  Endorsed item can never jump ahead of an unreviewed Idea. Without it the
  draw stays uniform over the pool (back-compat for callers without status).
*/

const STAGE_PRIORITY = { Idea: 0, 'Needs Review': 1, Endorsed: 2 };

const stageRank = (problem, stageOf) => {
  if (typeof stageOf !== 'function') return 0;
  const status = stageOf(problem);
  return STAGE_PRIORITY[status] ?? 3;
};

export const pickNextWork = (problems = [], { random = false, exclude = [], stageOf = null } = {}) => {
  const excluded = new Set(exclude.filter(Boolean));
  const pool = problems.filter((problem) => problem && !excluded.has(problem.id));
  if (pool.length === 0) return null;

  if (random) {
    if (typeof stageOf === 'function') {
      let best = Infinity;
      for (const item of pool) best = Math.min(best, stageRank(item, stageOf));
      const tier = pool.filter((item) => stageRank(item, stageOf) === best);
      return tier[Math.floor(Math.random() * tier.length)];
    }
    return pool[Math.floor(Math.random() * pool.length)];
  }

  // Copy before sorting: the caller's array is route state, and a comparator
  // that mutates it would make the second call in a process see a different
  // order than the first.
  return [...pool].sort((a, b) => {
    const diff = (a.feedbacks?.length ?? 0) - (b.feedbacks?.length ?? 0);
    if (diff !== 0) return diff;
    return new Date(a.createdAt) - new Date(b.createdAt);
  })[0];
};

export default pickNextWork;
