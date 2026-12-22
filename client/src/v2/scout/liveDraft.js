/**
 * The draft the person is looking at, shared with the dock.
 *
 * Scout answers questions about the page, so on the Write page it has to see
 * the statement being edited — that text is not saved yet, so the server
 * cannot look it up. The Write page publishes it here and the dock sends it as
 * `context.draft`; a route change unmounts Write, which publishes null, so a
 * draft from another page can never be mistaken for this one.
 */
import { useSyncExternalStore } from 'react';

let current = null;
const listeners = new Set();

const emit = () => {
  for (const listener of listeners) listener();
};

export function setScoutLiveDraft(next) {
  const value =
    next && typeof next === 'object' && typeof next.latex === 'string' ? next : null;
  if (current === value) return;
  current = value;
  emit();
}

export function getScoutLiveDraft() {
  return current;
}

export function subscribeScoutLiveDraft(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useScoutLiveDraft() {
  return useSyncExternalStore(subscribeScoutLiveDraft, getScoutLiveDraft, () => null);
}
