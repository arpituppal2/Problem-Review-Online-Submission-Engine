/** Problem preview path, with no subpages. Matches ProblemPeekProvider. */
export const isProblemPreviewPath = (value = '') =>
  /^\/problems?\/[^/?#]+\/?(?:[?#].*)?$/i.test(String(value || '').trim());

/**
 * True for root-relative /problem/:id links and same-origin absolute problem
 * links. Those stay in the same tab so the workspace problem preview can open.
 */
export const isInternalProblemLink = (
  rawUrl = '',
  origin = typeof window !== 'undefined' ? window.location.origin : ''
) => {
  const value = String(rawUrl || '').trim();
  if (!value) return false;
  if (isProblemPreviewPath(value)) return true;
  if (!/^https?:\/\//i.test(value) || !origin) return false;
  try {
    const url = new URL(value, origin);
    return url.origin === origin && isProblemPreviewPath(`${url.pathname}${url.search}${url.hash}`);
  } catch {
    return false;
  }
};
