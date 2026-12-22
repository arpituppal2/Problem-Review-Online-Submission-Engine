/*
  Code appearance.

  Code is not the interface. A reader may want an OLED-black workspace while
  keeping code in a quiet light palette, or a dark code theme inside the light
  workspace. This module owns that independent choice: a named palette, a type
  size and a weight. The palette is applied as inline custom properties so the
  existing LaTeX highlighter can consume it without rebuilding CodeMirror.
*/

import { CODE_APPEARANCE_EVENT } from '../utils/codeAppearanceEvent.js';

export const CODE_APPEARANCE_KEY = 'prose:v2-code';

export const DEFAULT_CODE_APPEARANCE = Object.freeze({
  theme: 'interface',
  size: 13,
  weight: 400,
});

export const CODE_FONT_SIZES = Object.freeze(
  Array.from({ length: 13 }, (_, index) => index + 8)
);
export const CODE_FONT_WEIGHTS = Object.freeze([400, 600, 700]);
export const CODE_FONT_WEIGHT_LABELS = Object.freeze({
  400: 'Regular',
  600: 'Semibold',
  700: 'Bold',
});

/*
  Each palette declares the same small vocabulary the LaTeX highlighter uses.
  Named palettes carry their own surface and border, taken from the editor
  themes they name rather than approximated from the surrounding interface.
*/
const LINEAR_LIGHT = Object.freeze({
  bg: '#f8f8f9',
  fg: '#2f2f31',
  border: '#e3e3e3',
  gutter: '#9c9c9e',
  comment: '#5b5c5e',
  keyword: '#c92da3',
  string: '#2f2f31',
  number: '#057f7f',
  operator: '#2f2f31',
  bracket: '#5b5c5e',
  meta: '#c45f00',
  invalid: '#e1243a',
  caret: '#1b1b1b',
});

const LINEAR_DARK = Object.freeze({
  bg: '#111212',
  fg: '#e2e3e5',
  border: '#232325',
  gutter: '#565658',
  comment: '#949597',
  keyword: '#f79ce0',
  string: '#fede9e',
  number: '#82dbdb',
  operator: '#e2e3e5',
  bracket: '#949597',
  meta: '#f6be8b',
  invalid: '#fe5c6b',
  caret: '#ffffff',
});

const GITHUB_LIGHT = Object.freeze({
  bg: '#ffffff',
  fg: '#24292f',
  border: '#d0d7de',
  gutter: '#6e7781',
  comment: '#6e7781',
  keyword: '#cf222e',
  string: '#0a3069',
  number: '#0550ae',
  operator: '#24292f',
  bracket: '#57606a',
  meta: '#8250df',
  invalid: '#cf222e',
  caret: '#0969da',
});

const GITHUB_DARK = Object.freeze({
  bg: '#0d1117',
  fg: '#e6edf3',
  border: '#30363d',
  gutter: '#8b949e',
  comment: '#8b949e',
  keyword: '#ff7b72',
  string: '#a5d6ff',
  number: '#79c0ff',
  operator: '#e6edf3',
  bracket: '#8b949e',
  meta: '#d2a8ff',
  invalid: '#ffa198',
  caret: '#58a6ff',
});

const SOLARIZED_LIGHT = Object.freeze({
  bg: '#fdf6e3',
  fg: '#657b83',
  border: '#eee8d5',
  gutter: '#93a1a1',
  comment: '#93a1a1',
  keyword: '#859900',
  string: '#2aa198',
  number: '#d33682',
  operator: '#657b83',
  bracket: '#586e75',
  meta: '#6c71c4',
  invalid: '#dc322f',
  caret: '#657b83',
});

const SOLARIZED_DARK = Object.freeze({
  bg: '#002b36',
  fg: '#839496',
  border: '#073642',
  gutter: '#586e75',
  comment: '#586e75',
  keyword: '#859900',
  string: '#2aa198',
  number: '#d33682',
  operator: '#839496',
  bracket: '#93a1a1',
  meta: '#6c71c4',
  invalid: '#dc322f',
  caret: '#839496',
});

export const CODE_THEMES = Object.freeze([
  {
    id: 'interface',
    label: 'Match interface',
    tone: 'interface',
    palette: null,
  },
  {
    id: 'linear-auto',
    label: 'Linear Auto',
    tone: 'auto',
    palettes: Object.freeze({ light: LINEAR_LIGHT, dark: LINEAR_DARK }),
  },
  {
    id: 'linear-light',
    label: 'Linear Light',
    tone: 'light',
    palette: LINEAR_LIGHT,
  },
  {
    id: 'linear-dark',
    label: 'Linear Dark',
    tone: 'dark',
    palette: LINEAR_DARK,
  },
  {
    id: 'github-auto',
    label: 'GitHub Auto',
    tone: 'auto',
    palettes: Object.freeze({ light: GITHUB_LIGHT, dark: GITHUB_DARK }),
  },
  {
    id: 'github-light',
    label: 'GitHub Light',
    tone: 'light',
    palette: GITHUB_LIGHT,
  },
  {
    id: 'github-dark',
    label: 'GitHub Dark',
    tone: 'dark',
    palette: GITHUB_DARK,
  },
  {
    id: 'solarized-light',
    label: 'Solarized Light',
    tone: 'light',
    palette: SOLARIZED_LIGHT,
  },
  {
    id: 'solarized-dark',
    label: 'Solarized Dark',
    tone: 'dark',
    palette: SOLARIZED_DARK,
  },
]);

export const CODE_THEME_IDS = new Set(CODE_THEMES.map((theme) => theme.id));

/* The palette vocabulary maps onto the same custom properties the highlighter
   already reads. Keep this list in sync with LatexEditor.css. */
const COLOR_VARIABLES = Object.freeze({
  bg: '--code-bg',
  fg: '--code-fg',
  border: '--code-border',
  gutter: '--code-gutter',
  comment: '--code-comment',
  keyword: '--code-keyword',
  string: '--code-string',
  number: '--code-number',
  operator: '--code-operator',
  bracket: '--code-bracket',
  meta: '--code-meta',
  invalid: '--code-invalid',
  caret: '--code-caret',
});

export const CODE_COLOR_VARS = Object.freeze(Object.values(COLOR_VARIABLES));

const readJson = (key) => {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

const LEGACY_CODE_THEME_IDS = Object.freeze({
  'linear-colorblind': 'linear-light',
});

export function getCodeThemeDefinition(id) {
  const resolved = LEGACY_CODE_THEME_IDS[id] || id;
  return CODE_THEMES.find((theme) => theme.id === resolved) || CODE_THEMES[0];
}

export function getCodeThemePalette(id, tone = 'light') {
  const theme = getCodeThemeDefinition(id);
  if (theme.palettes) return theme.palettes[tone === 'dark' ? 'dark' : 'light'];
  return theme.palette;
}

const interfaceTone = (root) => {
  const theme = root?.getAttribute?.('data-theme') || root?.dataset?.theme || '';
  return theme === 'dark' ? 'dark' : 'light';
};

export function sanitizeCodeAppearance(source = {}) {
  const theme = getCodeThemeDefinition(source.theme);
  const numericSize = Number(source.size);
  const numericWeight = Number(source.weight);
  return {
    theme: theme.id,
    size: CODE_FONT_SIZES.includes(numericSize) ? numericSize : DEFAULT_CODE_APPEARANCE.size,
    weight: CODE_FONT_WEIGHTS.includes(numericWeight)
      ? numericWeight
      : DEFAULT_CODE_APPEARANCE.weight,
  };
}

export function getCodeAppearance() {
  const stored = readJson(CODE_APPEARANCE_KEY);
  return sanitizeCodeAppearance(stored && typeof stored === 'object' ? stored : {});
}

export function codeAppearanceEqualsDefault(source) {
  const appearance = sanitizeCodeAppearance(source);
  return (
    appearance.theme === DEFAULT_CODE_APPEARANCE.theme &&
    appearance.size === DEFAULT_CODE_APPEARANCE.size &&
    appearance.weight === DEFAULT_CODE_APPEARANCE.weight
  );
}

export function applyCodeAppearance(
  source = getCodeAppearance(),
  root = typeof document !== 'undefined' ? document.documentElement : null
) {
  const appearance = sanitizeCodeAppearance(source);
  if (!root?.style?.setProperty || !root?.style?.removeProperty) return appearance;

  // Clear every palette property first. A switch back to "Match interface"
  // must not leave the previous code surface behind.
  for (const property of CODE_COLOR_VARS) root.style.removeProperty(property);

  const theme = getCodeThemeDefinition(appearance.theme);
  const palette = theme.palettes
    ? theme.palettes[interfaceTone(root)]
    : theme.palette;

  if (palette) {
    if (typeof root.setAttribute === 'function') root.setAttribute('data-code-theme', theme.id);
    if (root.dataset) root.dataset.codeTheme = theme.id;
    for (const [key, property] of Object.entries(COLOR_VARIABLES)) {
      root.style.setProperty(property, palette[key]);
    }
  } else {
    if (typeof root.removeAttribute === 'function') root.removeAttribute('data-code-theme');
    if (root.dataset) delete root.dataset.codeTheme;
  }

  // Type is independent of the palette and also drives the gutter, which is
  // always two pixels smaller.
  const readStyle = (name) =>
    typeof root.style.getPropertyValue === 'function' ? root.style.getPropertyValue(name) : '';
  const previousType = `${readStyle('--code-font-size')}:${readStyle('--code-font-weight')}`;
  root.style.setProperty('--code-font-size', `${appearance.size}px`);
  root.style.setProperty('--code-font-weight', String(appearance.weight));
  const typeChanged = previousType !== `${appearance.size}px:${appearance.weight}`;
  // CodeMirror keeps line-number rows at their measured heights. The editor
  // frame may keep its size when only type changes, so mounted editors need a
  // hint to measure the new line height and realign the gutter.
  if (typeChanged && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(CODE_APPEARANCE_EVENT));
  }
  return appearance;
}

export function writeCodeAppearance(source) {
  const appearance = sanitizeCodeAppearance(source);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CODE_APPEARANCE_KEY, JSON.stringify(appearance));
    }
  } catch {
    /* Private mode: the current session still applies the inline values. */
  }
  return appearance;
}

export function saveCodeAppearance(
  source,
  root = typeof document !== 'undefined' ? document.documentElement : null
) {
  const appearance = writeCodeAppearance(source);
  applyCodeAppearance(appearance, root);
  return appearance;
}

export function clearCodeAppearance(
  root = typeof document !== 'undefined' ? document.documentElement : null
) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(CODE_APPEARANCE_KEY);
  } catch {
    /* ignore */
  }
  const appearance = { ...DEFAULT_CODE_APPEARANCE };
  applyCodeAppearance(appearance, root);
  return appearance;
}
