/*
  Custom light and dark appearances.

  Each appearance has three knobs — accent, background and contrast — but every
  other token is derived here, including text, borders and surfaces. That is
  deliberate: a user can pick any two colours and the interface still has a
  readable hierarchy. The picker value is the user's choice; when an accent is
  too dim to read on the chosen canvas this module moves it to WCAG AA.
*/

const APPEARANCE_KEY = 'prose:v2-appearance';
const APPEARANCE_CSS_KEY = 'prose:v2-appearance-css';
export const APPEARANCE_CHANGED_EVENT = 'prose:appearance-changed';
const LEGACY_DARK_KEY = 'prose:v2-theme';
const LEGACY_DARK_CSS_KEY = 'prose:v2-theme-css';
const LEGACY_THEME_KEY = 'prose_custom_theme';
const LEGACY_PALETTE_KEY = 'prose_palette_id';

export const CONTRAST_MIN = 15;
export const CONTRAST_MAX = 100;
export const DEFAULT_DARK_THEME = Object.freeze({
  accent: '#4D9FDC',
  sidebar: '#09090B',
  background: '#131215',
  contrast: 30,
});
export const DEFAULT_LIGHT_THEME = Object.freeze({
  accent: '#2774AE',
  sidebar: '#F5F3F9',
  background: '#FCFCFD',
  contrast: 30,
});
// Kept for callers that still mean "the default custom appearance" (dark).
export const DEFAULT_CUSTOM_THEME = DEFAULT_DARK_THEME;
export const getDefaultCustomTheme = (mode) =>
  (mode === 'light' ? DEFAULT_LIGHT_THEME : DEFAULT_DARK_THEME);

const TEXT_LIGHT = '#FFFFFF';
const TEXT_DARK = '#000000';
const STATUS_INK = {
  ok: '#4CB782',
  bad: '#EB5757',
  warn: '#E0A84A',
  cmd: '#8BB8E8',
  math: '#E9B7FF',
};

/* Every inline property this module may write. Clearing the full list keeps a
   switch back to Light, or a reset, from leaving a custom surface behind. */
const THEME_VARS = [
  '--bg',
  '--panel',
  '--raised',
  '--rail-2',
  '--side-wash',
  '--side-wash-end',
  '--hover',
  '--selected',
  '--line',
  '--panel-edge',
  '--panel-hairline',
  '--panel-shadow-rgb',
  '--panel-shadow-contact',
  '--panel-shadow-cast',
  '--line-2',
  '--t1',
  '--t2',
  '--t3',
  '--t4',
  '--accent',
  '--accent-soft',
  '--on-accent',
  '--ink',
  '--on-ink',
  '--ok',
  '--ok-soft',
  '--bad',
  '--bad-soft',
  '--warn',
  '--warn-soft',
  '--glass',
  '--scrim',
  '--peek-scrim',
  '--gutter',
  '--code',
  '--cmd',
  '--math',
  '--cmt',
];

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function normalizeHex(value) {
  const raw = String(value || '').trim();
  const short = raw.match(/^#([0-9a-f]{3})$/i);
  if (short) {
    const [r, g, b] = short[1].split('');
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  const full = raw.match(/^#([0-9a-f]{6})$/i);
  return full ? `#${full[1]}`.toUpperCase() : null;
}

export function clampContrast(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_CUSTOM_THEME.contrast;
  return Math.round(clamp(number, CONTRAST_MIN, CONTRAST_MAX));
}

export function sanitizeCustomTheme(source = {}, mode = 'dark') {
  const fallback = getDefaultCustomTheme(mode);
  return {
    accent: normalizeHex(source.accent) || fallback.accent,
    sidebar: normalizeHex(source.sidebar) || fallback.sidebar,
    background: normalizeHex(source.background) || fallback.background,
    contrast: clampContrast(source.contrast),
  };
}

export function customThemeEqualsDefault(source, mode = 'dark') {
  const theme = sanitizeCustomTheme(source, mode);
  const fallback = getDefaultCustomTheme(mode);
  return (
    theme.accent === fallback.accent &&
    theme.sidebar === fallback.sidebar &&
    theme.background === fallback.background &&
    theme.contrast === fallback.contrast
  );
}

const readJson = (key) => {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

const normalizeMode = (mode) => (mode === 'light' ? 'light' : 'dark');

/* One appearance store for both modes. The legacy single dark palette is
   read until the first save, so existing custom themes survive this change. */
function readAppearance() {
  const stored = readJson(APPEARANCE_KEY);
  if (stored && typeof stored === 'object') {
    return {
      light: stored.light && typeof stored.light === 'object' ? stored.light : null,
      dark: stored.dark && typeof stored.dark === 'object' ? stored.dark : null,
    };
  }
  const legacyDark = readJson(LEGACY_DARK_KEY);
  return {
    light: null,
    dark: legacyDark && typeof legacyDark === 'object' ? legacyDark : null,
  };
}

function appearanceCss(appearance) {
  const css = {};
  for (const mode of ['light', 'dark']) {
    if (!appearance[mode]) continue;
    const vars = deriveCustomTheme(appearance[mode]);
    css[mode] = Object.fromEntries(
      Object.entries(vars).filter(([property]) => property.startsWith('--'))
    );
  }
  return css;
}

function persistAppearance(appearance) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (!appearance.light && !appearance.dark) {
      localStorage.removeItem(APPEARANCE_KEY);
      localStorage.removeItem(APPEARANCE_CSS_KEY);
    } else {
      localStorage.setItem(
        APPEARANCE_KEY,
        JSON.stringify({ light: appearance.light || null, dark: appearance.dark || null })
      );
      // Precomputed values let index.html paint the active custom palette before
      // React mounts, without duplicating the colour maths in a boot script.
      localStorage.setItem(APPEARANCE_CSS_KEY, JSON.stringify(appearanceCss(appearance)));
    }
    localStorage.removeItem(LEGACY_DARK_KEY);
    localStorage.removeItem(LEGACY_DARK_CSS_KEY);
    // These belonged to the pre-token appearance editor. Remove them so a
    // reset cannot be undone by a stale pre-hydration value.
    localStorage.removeItem(LEGACY_THEME_KEY);
    localStorage.removeItem(LEGACY_PALETTE_KEY);
  } catch {
    /* Private mode: the in-session inline values still apply. */
  }
}

export function hasCustomTheme(mode = 'dark') {
  return Boolean(readAppearance()[normalizeMode(mode)]);
}

export function getCustomTheme(mode = 'dark') {
  const selected = normalizeMode(mode);
  const stored = readAppearance()[selected];
  return sanitizeCustomTheme(
    stored && typeof stored === 'object' ? stored : {},
    selected
  );
}

const announceAppearanceChange = () => {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(APPEARANCE_CHANGED_EVENT));
  }
};

export function writeCustomTheme(source, mode = 'dark') {
  const selected = normalizeMode(mode);
  const theme = sanitizeCustomTheme(source, selected);
  const appearance = readAppearance();
  appearance[selected] = theme;
  persistAppearance(appearance);
  announceAppearanceChange();
  return theme;
}

export function clearCustomTheme(mode = 'dark') {
  const appearance = readAppearance();
  appearance[normalizeMode(mode)] = null;
  persistAppearance(appearance);
  announceAppearanceChange();
}

const rgb = (hex) => {
  const normalized = normalizeHex(hex) || DEFAULT_CUSTOM_THEME.background;
  return [0, 2, 4].map((index) => parseInt(normalized.slice(index + 1, index + 3), 16));
};

const hex = (values) =>
  `#${values
    .map((value) => Math.round(clamp(value, 0, 255)).toString(16).padStart(2, '0'))
    .join('')}`.toUpperCase();

export function relativeLuminance(color) {
  const [r, g, b] = rgb(color);
  const channel = (value) => {
    const s = value / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(foreground, background) {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const mix = (from, to, amount) => {
  const a = rgb(from);
  const b = rgb(to);
  return hex(a.map((value, index) => value + (b[index] - value) * amount));
};

const alpha = (color, opacity) => {
  const [r, g, b] = rgb(color);
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
};

const bestInk = (background) =>
  contrastRatio(TEXT_LIGHT, background) >= contrastRatio(TEXT_DARK, background)
    ? TEXT_LIGHT
    : TEXT_DARK;

const ensureContrast = (color, surface, minimum = 4.5) => {
  const normalized = normalizeHex(color);
  if (!normalized || contrastRatio(normalized, surface) >= minimum) return normalized;
  const ink = bestInk(surface);
  let low = 0;
  let high = 1;
  for (let step = 0; step < 24; step += 1) {
    const middle = (low + high) / 2;
    if (contrastRatio(mix(normalized, ink, middle), surface) >= minimum) high = middle;
    else low = middle;
  }
  return mix(normalized, ink, high);
};

/* Binary-search the nearest tint of the chosen foreground that clears a
   target contrast. The target is evaluated against the brightest surface for
   light ink (raised panels) or the darkest for dark ink, so one text token
   stays readable on the canvas, panel and raised card alike. */
const textTone = (surface, ink, target) => {
  if (contrastRatio(ink, surface) <= target) return ink;
  let low = 0;
  let high = 1;
  for (let step = 0; step < 24; step += 1) {
    const middle = (low + high) / 2;
    if (contrastRatio(mix(surface, ink, middle), surface) >= target) high = middle;
    else low = middle;
  }
  return mix(surface, ink, high);
};

export function deriveCustomTheme(source = DEFAULT_CUSTOM_THEME) {
  const theme = sanitizeCustomTheme(source);
  const surfaceLuminance = relativeLuminance(theme.background);
  const lightInk = bestInk(theme.background) === TEXT_LIGHT;
  const ink = lightInk ? TEXT_LIGHT : TEXT_DARK;
  const progress = (theme.contrast - CONTRAST_MIN) / (CONTRAST_MAX - CONTRAST_MIN);
  const defaultProgress = (30 - CONTRAST_MIN) / (CONTRAST_MAX - CONTRAST_MIN);

  // The picked main plane is the anchor. Contrast moves the rail and gutter
  // relative to it: below 30 the rail blends toward the canvas, and above 30
  // it moves away toward the ink side, so the slider changes the actual
  // sidebar surface instead of only hardening borders. At the default 30 the
  // picked colours are exact.
  const lowBlend = Math.max(0, (defaultProgress - progress) / defaultProgress);
  const highBlend = Math.max(0, (progress - defaultProgress) / (1 - defaultProgress));
  // Light surfaces deepen the rail toward black; dark surfaces lift it toward
  // white. That gives the near-black rail somewhere to travel, instead of
  // asking a #09090B rail to become more black at the top of the slider.
  const railAwayInk = lightInk ? TEXT_LIGHT : TEXT_DARK;
  const sidebar = mix(
    mix(theme.sidebar, theme.background, lowBlend * 0.65),
    railAwayInk,
    highBlend * 0.075
  );
  const background = theme.background;

  // The main plane is the picked colour; raised cards lift away from it in
  // both directions, mirroring the base themes' panel > canvas relationship.
  const panel = background;
  const raised = mix(background, TEXT_LIGHT, lightInk ? 0.035 : 0.065);
  const rail2 = mix(sidebar, ink, 0.045);

  const surfaces = [background, raised, sidebar];
  const worstSurface = lightInk
    ? surfaces.reduce((worst, surface) =>
        relativeLuminance(surface) > relativeLuminance(worst) ? surface : worst
      )
    : surfaces.reduce((worst, surface) =>
        relativeLuminance(surface) < relativeLuminance(worst) ? surface : worst
      );
  // The accent is chosen for the canvas and cards, not for the rail's own
  // surface. Keep the picked accent stable as contrast moves; only lift it
  // when it would fail on the plane where accent text is actually read.
  const accentSurfaces = [background, raised];
  const accentSurface = lightInk
    ? accentSurfaces.reduce((worst, surface) =>
        relativeLuminance(surface) > relativeLuminance(worst) ? surface : worst
      )
    : accentSurfaces.reduce((worst, surface) =>
        relativeLuminance(surface) < relativeLuminance(worst) ? surface : worst
      );

  // 15 is deliberately quiet but never below AA; 100 is near-white/near-black.
  const t1 = textTone(worstSurface, ink, 8.5 + 8.5 * progress);
  const t2 = textTone(worstSurface, ink, 5.4 + 4.6 * progress);
  const t3 = textTone(worstSurface, ink, 4.5 + 2.4 * progress);
  const t4 = textTone(worstSurface, ink, 4.5 + 1.6 * progress);

  // Borders follow a convex ramp, not the straight line they used to: the
  // default 30 has to stay quiet, and the top of the range has to be
  // unmistakable. Squaring the progress leaves 15-40 almost as it was and lets
  // 70-100 do the work, so 70 now carries the weight 100 used to and 100 is a
  // near-black frame rather than a slightly deeper grey.
  const ramp = progress * progress;
  const line = mix(panel, ink, 0.08 + ramp * 0.47);
  const edge = mix(panel, ink, 0.1 + ramp * 0.62);
  const line2 = mix(panel, ink, 0.14 + ramp * 0.5);
  // The panel edge is a faint ring plus a bottom-weighted cast, not a border.
  // Contrast deepens the ring, the contact and the cast together, so the
  // frame gets stronger without turning into a hard outline.
  const panelHairline = lightInk ? 46 + ramp * 38 : 27 + ramp * 48;
  const panelShadowRgb = lightInk ? '0 0 0' : '21 22 28';
  const panelShadowContact = lightInk
    ? 0.28 + progress * 0.16
    : 0.04 + progress * 0.03;
  const panelShadowCast = lightInk
    ? 0.34 + progress * 0.18
    : 0.1 + progress * 0.06;

  const accent = ensureContrast(theme.accent, accentSurface, 4.5);
  const onAccent = bestInk(accent);
  const status = Object.fromEntries(
    Object.entries(STATUS_INK).map(([key, value]) => [
      key,
      ensureContrast(value, worstSurface, 4.5),
    ])
  );

  const hover = lightInk ? alpha(TEXT_LIGHT, 0.045) : alpha(TEXT_DARK, 0.04);
  const selected = lightInk ? alpha(TEXT_LIGHT, 0.07) : alpha(TEXT_DARK, 0.07);

  return {
    '--bg': background,
    '--panel': panel,
    '--raised': raised,
    '--rail-2': rail2,
    '--side-wash': sidebar,
    '--side-wash-end': sidebar,
    '--hover': hover,
    '--selected': selected,
    '--line': line,
    '--panel-edge': edge,
    '--panel-hairline': `${Math.round(panelHairline)}%`,
    '--panel-shadow-rgb': panelShadowRgb,
    '--panel-shadow-contact': String(Math.round(panelShadowContact * 1000) / 1000),
    '--panel-shadow-cast': String(Math.round(panelShadowCast * 1000) / 1000),
    '--line-2': line2,
    '--t1': t1,
    '--t2': t2,
    '--t3': t3,
    '--t4': t4,
    '--accent': accent,
    '--accent-soft': alpha(accent, 0.14),
    '--on-accent': onAccent,
    '--ink': accent,
    '--on-ink': onAccent,
    '--ok': status.ok,
    '--ok-soft': alpha(status.ok, 0.14),
    '--bad': status.bad,
    '--bad-soft': alpha(status.bad, 0.14),
    '--warn': status.warn,
    '--warn-soft': alpha(status.warn, 0.14),
    '--glass': alpha(panel, 0.86),
    '--scrim': 'rgba(0, 0, 0, 0.5)',
    '--peek-scrim': 'rgba(0, 0, 0, 0.28)',
    '--gutter': line2,
    '--code': t1,
    '--cmd': status.cmd,
    '--math': status.math,
    '--cmt': t3,
    // Kept as a variable for callers that want to know the inferred direction.
    _lightSurface: lightInk ? '0' : '1',
    _surfaceLuminance: String(surfaceLuminance),
  };
}

export function analyzeCustomTheme(source = DEFAULT_CUSTOM_THEME) {
  const theme = sanitizeCustomTheme(source);
  const vars = deriveCustomTheme(theme);
  const surfaces = [vars['--bg'], vars['--raised'], vars['--side-wash-end']];
  const bodyContrast = Math.min(
    ...surfaces.map((surface) => contrastRatio(vars['--t2'], surface))
  );
  const accentContrast = Math.min(
    ...surfaces.map((surface) => contrastRatio(vars['--accent'], surface))
  );
  return {
    bodyContrast: Math.round(bodyContrast * 10) / 10,
    accentContrast: Math.round(accentContrast * 10) / 10,
    accentAdjusted: vars['--accent'] !== normalizeHex(theme.accent),
    lightSurface: vars._lightSurface === '1',
  };
}

export function clearCustomThemeVars(root = typeof document !== 'undefined' ? document.documentElement : null) {
  if (!root?.style?.removeProperty) return;
  for (const property of THEME_VARS) root.style.removeProperty(property);
  /* Retired with the flat panel. Old custom palettes may still carry this
     inline gradient even though no rule reads it now. */
  root.style.removeProperty('--content-wash');
}

export function applyCustomThemeVars(
  source = getCustomTheme(),
  root = typeof document !== 'undefined' ? document.documentElement : null
) {
  if (!root?.style?.setProperty) return null;
  const vars = deriveCustomTheme(source);
  for (const [property, value] of Object.entries(vars)) {
    if (!property.startsWith('_')) root.style.setProperty(property, value);
  }
  return vars;
}

/* Called by theme.js after every data-theme change. Light and Dark each use
   their own saved palette; Reading and unknown surfaces fall back to tokens. */
export function syncCustomThemeForTheme(
  resolved,
  root = typeof document !== 'undefined' ? document.documentElement : null,
  { custom = true } = {}
) {
  clearCustomThemeVars(root);
  if (!custom || (resolved !== 'light' && resolved !== 'dark')) return null;
  if (!hasCustomTheme(resolved)) return null;
  return applyCustomThemeVars(getCustomTheme(resolved), root);
}

export function refreshCustomTheme(
  root = typeof document !== 'undefined' ? document.documentElement : null
) {
  if (!root) return null;
  const resolved = root.getAttribute?.('data-theme');
  return syncCustomThemeForTheme(resolved, root);
}
