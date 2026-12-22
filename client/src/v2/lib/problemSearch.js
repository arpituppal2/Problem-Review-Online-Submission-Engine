/**
 * problemSearch.js
 *
 * Local mirror of the ⌘K problem ranking (server/src/routes/search.js):
 * exact displayId > prefix > contains (separators ignored) > topic > content.
 * The exam picker ranks its loaded bank with this while the server search for
 * the whole workspace is in flight, so an ID always answers on the first key.
 */

export const problemSearchScore = (problem = {}, query = '') => {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return 0;
  const needleBare = q.replace(/[-#\s]/g, '');
  const code = String(problem.code || problem.displayId || '').toLowerCase();
  const bare = code.replace(/[-#\s]/g, '');
  if (code === q || (needleBare && bare === needleBare)) return 6;
  if (code.startsWith(q) || (needleBare && bare.startsWith(needleBare))) return 5;
  if (code.includes(q) || (needleBare && bare.includes(needleBare))) return 4;

  const topics = Array.isArray(problem.topics)
    ? problem.topics
    : [problem.topic].filter(Boolean);
  if (topics.some((topic) => String(topic).toLowerCase().includes(q))) return 3;

  if (String(problem.title || problem.snippet || '').toLowerCase().includes(q)) return 2;
  if (String(problem.stage || '').toLowerCase().includes(q)) return 1;
  return 0;
};

export function rankProblemMatches(problems = [], query = '') {
  const list = Array.isArray(problems) ? problems : [];
  const q = String(query || '').trim();
  if (!q) return list.slice(0, 40);
  return list
    .map((problem) => ({ problem, score: problemSearchScore(problem, q) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ problem }) => problem)
    .slice(0, 40);
}
