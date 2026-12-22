/**
 * The problem currently on screen, published for the Scout dock.
 *
 * The page path alone names a problem id, but the server cannot see an unsaved
 * draft and the dock should not guess. The problem page publishes the visible
 * statement, code, topics, stage, difficulty and rating here (never the
 * answer or solution); a route change unmounts the page and clears it.
 */
import { useSyncExternalStore } from 'react';

let current = null;
const listeners = new Set();
const emit = () => { for (const listener of listeners) listener(); };

const shape = (next) => {
  if (!next || typeof next !== 'object') return null;
  const problem = next.problem && typeof next.problem === 'object' ? next.problem : null;
  const latex = String(next.latex ?? problem?.latex ?? '');
  // Each fold has its own explicit reveal: opening Answer never carries the
  // proof, and opening Solution never carries the answer.
  const answerRevealed = next.answerRevealed === true;
  const solutionRevealed = next.solutionRevealed === true;
  const solution = solutionRevealed ? String(next.solution ?? '') : '';
  const answer = answerRevealed ? String(next.answer ?? '') : '';
  const tikzMatch = latex.match(/\\begin\{tikzpicture\*?\}[\s\S]*?\\end\{tikzpicture\*?\}/);
  const tikzSource = String(next.tikzSource ?? problem?.tikzSource ?? tikzMatch?.[0] ?? '');
  if (!problem && !latex) return null;
  return {
    ...(next.page ? { page: String(next.page) } : {}),
    ...(next.problemId || problem?.id ? { problemId: String(next.problemId || problem.id) } : {}),
    ...(problem ? {
      problem: {
        id: String(problem.id || ''),
        displayId: String(problem.displayId || ''),
        latex,
        topics: Array.isArray(problem.topics) ? problem.topics : [],
        stage: String(problem.stage || ''),
        difficulty: problem.difficulty ?? null,
        eloRating: Number.isFinite(Number(problem.eloRating)) ? Number(problem.eloRating) : null,
      },
    } : {}),
    ...(latex ? { latex } : {}),
    answerRevealed,
    solutionRevealed,
    ...(solution ? { solution } : {}),
    ...(answer ? { answer } : {}),
    ...(tikzSource ? { tikzSource } : {}),
    ...(next.displayId ? { displayId: String(next.displayId) } : {}),
  };
};

export function setScoutPageContext(next) {
  const value = shape(next);
  if (JSON.stringify(current) === JSON.stringify(value)) return;
  current = value;
  emit();
}

export function getScoutPageContext() {
  return current;
}

export function subscribeScoutPageContext(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useScoutPageContext() {
  return useSyncExternalStore(subscribeScoutPageContext, getScoutPageContext, () => null);
}
