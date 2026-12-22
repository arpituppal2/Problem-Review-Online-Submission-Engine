import { MODE, modeForPath } from '../utils/surfaceModes.js';
import { applyCodeAppearance, getCodeAppearance } from './codeTheme.js';
import { syncCustomThemeForTheme } from './themeCustomization.js';

const KEY = 'prose:theme';
const ALLOWED = new Set(['system', 'light', 'dark', 'reading']);
export const THEME_SWAP_EVENT = 'prose:theme-swapped';
const SWAPPING_ATTR = 'data-theme-swapping';
let themeSwapToken = 0;

const announceThemeSwap = () => {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(THEME_SWAP_EVENT));
  }
};

export function resolveTheme(preference = 'dark') {
  const pref = ALLOWED.has(preference) ? preference : 'dark';
  if (pref === 'light') return 'light';
  if (pref === 'reading') return 'reading';
  if (pref === 'dark') return 'dark';
  if (pref === 'system') {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches) {
      return 'light';
    }
    return 'dark';
  }
  return 'dark';
}

export function getThemePreference() {
  if (typeof localStorage === 'undefined') return 'dark';
  const v = localStorage.getItem(KEY);
  return ALLOWED.has(v) ? v : 'dark';
}

export function setThemePreference(preference, onSwap) {
  const pref = ALLOWED.has(preference) ? preference : 'system';
  if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, pref);
  applyTheme(pref, undefined, onSwap);
  return pref;
}

/* `onSwap` runs inside the update callback, after the old page has been
   captured and before the new page is captured. Components use it to move
   their own controls into the same view transition instead of lagging behind
   it or updating before the old snapshot exists. */
export function applyTheme(
  preference = getThemePreference(),
  root = typeof document !== 'undefined' ? document.documentElement : null,
  onSwap
) {
  if (!root) return resolveTheme(preference);
  const resolved = resolveTheme(preference);
  const previous = typeof root.getAttribute === 'function' ? root.getAttribute('data-theme') : null;
  const token = ++themeSwapToken;
  const endSwap = () => {
    if (token === themeSwapToken) root.removeAttribute?.(SWAPPING_ATTR);
  };
  const swap = () => {
    root.setAttribute(SWAPPING_ATTR, '');
    try {
      root.setAttribute('data-theme', resolved);
      if (root.classList) {
        root.classList.toggle('dark', resolved === 'dark');
      }
      syncCustomThemeForTheme(resolved, root);
      applyCodeAppearance(getCodeAppearance(), root);
      if (typeof onSwap === 'function') onSwap();
    } catch (error) {
      endSwap();
      throw error;
    }
  };
  const isPageRoot = typeof document !== 'undefined' && root === document.documentElement;
  const reduceMotion =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  /* A theme change is a whole-viewport change: the rail, the canvas and every
     panel must repaint on the same frame. A view transition snapshots the old
     and new pages and dissolves between them, so no element can lag a beat
     behind the others the way property-level transitions did. */
  // A hidden tab can skip or stall the View Transition update callback, which
  // drops the theme shift until the member returns. Apply hidden changes
  // directly so UI actions that ran off-page still stick.
  const pageHidden = typeof document !== 'undefined' && (document.hidden || document.visibilityState === 'hidden');
  if (
    previous &&
    previous !== resolved &&
    isPageRoot &&
    !reduceMotion &&
    !pageHidden &&
    typeof document.startViewTransition === 'function'
  ) {
    try {
      const transition = document.startViewTransition(swap);
      /* Rejections are the skipped/aborted path (hidden tab, interrupted
         swap), and must clean up and announce too. */
      transition?.finished?.then(
        () => {
          endSwap();
          announceThemeSwap();
        },
        () => {
          endSwap();
          announceThemeSwap();
        }
      );
      /* Safety net: a skipped/background transition should never leave every
         control in the app with transitions disabled. */
      setTimeout(endSwap, 1000);
      return resolved;
    } catch {
      /* Enhancement only — older engines take the direct swap below. */
    }
  }
  swap();
  /* rAF is paused in background tabs; a timer always releases the suppression. */
  setTimeout(endSwap, 32);
  announceThemeSwap();
  return resolved;
}

/*
  Public marketing and auth routes are light-only (PUBLIC_PATHS in
  utils/surfaceModes.js) and carry no theme switch, with one exception: the
  landing is Linear's night canvas, so its real workspace preview can use the
  dark app surfaces. The rest still read the v2 token set, so a saved dark
  preference or a dark OS used to repaint /login dark even though the surface
  has one deliberate light appearance. Resolve those paths to light regardless
  of the stored preference; organizer and owner routes keep honouring it.
*/
const DARK_PUBLIC_PATHS = new Set(['/']);

export function themeForPath(
  preference = getThemePreference(),
  pathname = typeof window !== 'undefined' ? window.location.pathname : '/'
) {
  if (DARK_PUBLIC_PATHS.has(pathname)) return 'dark';
  return modeForPath(pathname) === MODE.PUBLIC ? 'light' : resolveTheme(preference);
}

export function applyThemeForPath(
  preference = getThemePreference(),
  pathname = typeof window !== 'undefined' ? window.location.pathname : '/',
  root = typeof document !== 'undefined' ? document.documentElement : null
) {
  if (!root) return themeForPath(preference, pathname);
  const resolved = themeForPath(preference, pathname);
  root.setAttribute('data-theme', resolved);
  if (root.classList) {
    root.classList.toggle('dark', resolved === 'dark');
  }
  syncCustomThemeForTheme(resolved, root, {
    custom: modeForPath(pathname) !== MODE.PUBLIC,
  });
  applyCodeAppearance(getCodeAppearance(), root);
  return resolved;
}
