import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import api from './api';
import { useDemo } from './DemoContext';
import { useAuth } from './AuthContext';
import { hexToRgb, relativeLuminance } from './themeExtractor';
import { setWorkspaceMacros } from '../lib/katexMacros.js';

const ConfigContext = createContext(null);

const HEX6_RE = /^#[0-9a-fA-F]{6}$/;

// Derive the hover/subtle tokens from the accent the manager picked so a
// custom palette still yields distinct hover states without asking managers
// to hand-tune every token. Dark mode lightens instead of darkens.
export const deriveAccentTokens = (accentHex) => {
  const accent = HEX6_RE.test(String(accentHex || '')) ? accentHex : null;
  if (!accent) return {};
  const mix = (percent, toward) =>
    `color-mix(in srgb, ${accent} ${percent}%, ${toward})`;
  const isDark = document.documentElement.classList.contains('dark') || document.documentElement.dataset.theme === 'dark';
  return isDark
    ? {
        '--color-accent-hover': mix(70, '#FFFFFF'),
        '--color-accent-subtle': mix(24, '#000000'),
        '--background-color-accent-primary-hover': mix(82, '#FFFFFF'),
      }
    : {
        '--color-accent-hover': mix(80, '#0A1628'),
        '--color-accent-subtle': `${accent}1F`,
        '--background-color-accent-primary-hover': mix(85, '#0A1628'),
      };
};

/*
  Resolves the workspace logo for <img src>. Storage keys from
  POST /discussions/attachments look like `discussions/<orgId>/<file>` and
  must be fetched via GET /discussions/attachments/<orgId>/<file> (private
  bucket / disk). Absolute http(s), data:, and app-root paths can be used
  directly. Returns '' while unresolved so callers keep their fallback mark.
*/
const attachmentFetchPath = (logoRef) => {
  const raw = String(logoRef || '').trim();
  if (!raw) return '';
  // Already an attachments API path (with or without leading slash / api/).
  const normalized = raw.replace(/^\/+/, '').replace(/^api\//, '');
  const viaAttachments = normalized.match(/^discussions\/attachments\/([^/]+)\/([^/?#]+)/i);
  if (viaAttachments) {
    return `/discussions/attachments/${viaAttachments[1]}/${viaAttachments[2]}`;
  }
  // Storage key written by the upload route.
  const storageKey = normalized.match(/^discussions\/([^/]+)\/([^/?#]+)$/i);
  if (storageKey) {
    return `/discussions/attachments/${storageKey[1]}/${storageKey[2]}`;
  }
  return '';
};

export const useOrgLogoUrl = (logoRef) => {
  const [resolved, setResolved] = useState(() =>
    /^(https?:|data:|blob:)/i.test(String(logoRef || '')) ? logoRef : ''
  );
  useEffect(() => {
    let active = true;
    let objectUrl = '';
    const raw = String(logoRef || '').trim();
    if (!raw) {
      setResolved('');
      return undefined;
    }
    if (/^(https?:|data:|blob:)/i.test(raw)) {
      setResolved(raw);
      return undefined;
    }
    if (raw.startsWith('/') && !attachmentFetchPath(raw)) {
      setResolved(raw);
      return undefined;
    }
    const fetchPath = attachmentFetchPath(raw);
    if (!fetchPath) {
      setResolved('');
      return undefined;
    }
    api
      .get(fetchPath, { responseType: 'blob' })
      .then((response) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(response.data);
        setResolved(objectUrl);
      })
      .catch(() => {
        if (active) setResolved('');
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [logoRef]);
  return resolved;
};

export const DEFAULT_LIGHT_THEME = {
  primaryColor: '#2774AE',
  accentColor: '#2774AE',
  accentHoverColor: '#005587',
  sidebarColor: '#F7F7F8',
  ctaColor: '#2774AE',
  ctaTextColor: '#FFFFFF',
  ctaHoverColor: '#005587',
  backgroundColor: '#F5F8FC',
  surfaceColor: '#FFFFFF',
  surface2Color: '#EEF4FA',
  surfaceOffsetColor: '#E3EEF7',
  dividerColor: '#DDE8F4',
  borderColor: '#C8D8EA',
  textColor: '#0A1628',
  textMutedColor: '#2C4A6E',
  textFaintColor: '#4A6B8A',
  textInverseColor: '#FFFFFF',
};

export const DEFAULT_DARK_THEME = {
  primaryColor: '#BFD9F0',
  accentColor: '#8BB8E8',
  accentHoverColor: '#A8C8EE',
  sidebarColor: '#0A0A0C',
  ctaColor: '#2774AE',
  ctaTextColor: '#FFFFFF',
  ctaHoverColor: '#3D8BC4',
  backgroundColor: '#0A0A0C',
  surfaceColor: '#121214',
  surface2Color: '#1A1A1E',
  surfaceOffsetColor: '#222228',
  dividerColor: 'rgba(255, 255, 255, 0.07)',
  borderColor: 'rgba(255, 255, 255, 0.08)',
  textColor: '#F4F5F7',
  textMutedColor: '#A8ADB7',
  textFaintColor: '#7A8090',
  textInverseColor: '#0A0A0C',
};

// Curated one-click presets: each defines a full light + dark pair.
export const THEME_PRESETS = [
  {
    id: 'prose-classic',
    name: 'P.R.O.S.E. Classic',
    description: 'The default blue identity',
    light: { ...DEFAULT_LIGHT_THEME },
    dark: { ...DEFAULT_DARK_THEME },
  },
  {
    id: 'midnight-ops',
    name: 'Midnight Ops',
    description: 'Deep navy surfaces, electric accent',
    light: {
      primaryColor: '#0F2B46',
      accentColor: '#1D6FB8',
      accentHoverColor: '#155A96',
      sidebarColor: '#0F2B46',
      ctaColor: '#1D6FB8',
      ctaTextColor: '#FFFFFF',
      ctaHoverColor: '#155A96',
      backgroundColor: '#F2F6FA',
      surfaceColor: '#FFFFFF',
      surface2Color: '#E8F0F8',
      surfaceOffsetColor: '#DCE8F4',
      dividerColor: '#D3E2F0',
      borderColor: '#C0D4E8',
      textColor: '#0B1D33',
      textMutedColor: '#2A4A6E',
      textFaintColor: '#4A6B8A',
      textInverseColor: '#FFFFFF',
    },
    dark: {
      primaryColor: '#BFD9F0',
      accentColor: '#66A9E0',
      accentHoverColor: '#8FC2EE',
      sidebarColor: '#081524',
      ctaColor: '#1D6FB8',
      ctaTextColor: '#FFFFFF',
      ctaHoverColor: '#155A96',
      backgroundColor: '#081524',
      surfaceColor: '#0C1E33',
      surface2Color: '#10253D',
      surfaceOffsetColor: '#162D47',
      dividerColor: '#1E3A58',
      borderColor: '#2A4A6E',
      textColor: '#D9E9F7',
      textMutedColor: '#8FB6D9',
      textFaintColor: '#5C82A8',
      textInverseColor: '#081524',
    },
  },
  {
    id: 'paper-tournament',
    name: 'Paper & Ink',
    description: 'Warm paper surface, ink text, sharp red accent',
    light: {
      primaryColor: '#B4372C',
      accentColor: '#B4372C',
      accentHoverColor: '#932A21',
      sidebarColor: '#241F1B',
      ctaColor: '#E8A33D',
      ctaTextColor: '#241F1B',
      ctaHoverColor: '#F0B455',
      backgroundColor: '#F7F3EC',
      surfaceColor: '#FFFDF8',
      surface2Color: '#F1EAE0',
      surfaceOffsetColor: '#E9E0D2',
      dividerColor: '#E0D5C3',
      borderColor: '#D0C2AC',
      textColor: '#241F1B',
      textMutedColor: '#54493C',
      textFaintColor: '#8A7B66',
      textInverseColor: '#FFFFFF',
    },
    dark: {
      primaryColor: '#F0C4BE',
      accentColor: '#E0736A',
      accentHoverColor: '#F0A29A',
      sidebarColor: '#171310',
      ctaColor: '#E8A33D',
      ctaTextColor: '#241F1B',
      ctaHoverColor: '#F0B455',
      backgroundColor: '#171310',
      surfaceColor: '#1F1A15',
      surface2Color: '#262019',
      surfaceOffsetColor: '#2E2820',
      dividerColor: '#3E362B',
      borderColor: '#4C4335',
      textColor: '#F2EADF',
      textMutedColor: '#C9BDA9',
      textFaintColor: '#8F8270',
      textInverseColor: '#171310',
    },
  },
  {
    id: 'forest-ink',
    name: 'Forest Ink',
    description: 'Green identity on cool gray surfaces',
    light: {
      primaryColor: '#1F5C3D',
      accentColor: '#2E7D54',
      accentHoverColor: '#256A47',
      sidebarColor: '#16351F',
      ctaColor: '#F2A93B',
      ctaTextColor: '#16351F',
      ctaHoverColor: '#F5B95C',
      backgroundColor: '#F4F7F5',
      surfaceColor: '#FFFFFF',
      surface2Color: '#E9F0EB',
      surfaceOffsetColor: '#DDE8E1',
      dividerColor: '#D2E0D7',
      borderColor: '#BECFC3',
      textColor: '#13281B',
      textMutedColor: '#2E5340',
      textFaintColor: '#6E8A79',
      textInverseColor: '#FFFFFF',
    },
    dark: {
      primaryColor: '#BFE0CC',
      accentColor: '#6FBF96',
      accentHoverColor: '#93D4B0',
      sidebarColor: '#0B1C12',
      ctaColor: '#F2A93B',
      ctaTextColor: '#16351F',
      ctaHoverColor: '#F5B95C',
      backgroundColor: '#0B1C12',
      surfaceColor: '#102418',
      surface2Color: '#152C1E',
      surfaceOffsetColor: '#1B3625',
      dividerColor: '#254632',
      borderColor: '#2F573F',
      textColor: '#DFF0E6',
      textMutedColor: '#A5CDB5',
      textFaintColor: '#6FA58A',
      textInverseColor: '#0B1C12',
    },
  },
];

const DEFAULT_ORGANIZATION = {
  id: null,
  slug: 'workspace',
  name: 'Team Workspace',
  shortName: 'Workspace',
  topics: [
    'Draft',
    'Idea',
    'Algebra',
    'Estimathon',
    'Team Round',
    'Power Round',
    'Guts',
    'Tiebreaker',
    'Proof',
    'Short Answer',
  ],
  problemIdPolicy: 'global_number',
  problemIdPrefix: 'I',
  theme: DEFAULT_LIGHT_THEME,
  lightTheme: DEFAULT_LIGHT_THEME,
  darkTheme: DEFAULT_DARK_THEME,
  answerTypes: [
    'Numerical Response',
    'Exact Expression',
    'Proof',
    'Multi-part Proof',
    'Estimation',
    'Multiple Choice',
    'Written Response',
    'Code',
    'Design / Diagram',
    'File / Link Submission',
    'Rubric-scored',
  ],
};

// Fallback only — the demo API serves the workspace's own subject list, which
// these mirror so an offline/partial config still reads as a math workspace.
const DEMO_TOPICS = [
  'Algebra',
  'Number Theory',
  'Geometry',
  'Combinatorics',
  'Probability',
  'Logic',
  'Proof',
  'Puzzle',
];
const OLD_MATH_TOPICS = new Set(['Algebra', 'Geometry', 'Combinatorics', 'Number Theory']);

// Single source of truth for topic options: the manager-defined tag group
// "subject" wins (that's what the Tag-groups editor writes), then the flat
// topics list, then the defaults. Every dropdown/filter reads config.topics,
// so editing either manager setting shows up in Write / Add-Problems /
// Inventory / Testsolving immediately.
export const orgTopics = (organization, fallbackTopics) => {
  const subject = organization?.tagGroups?.subject;
  if (Array.isArray(subject) && subject.length) return subject;
  if (Array.isArray(organization?.topics) && organization.topics.length) return organization.topics;
  return Array.isArray(fallbackTopics) && fallbackTopics.length
    ? fallbackTopics
    : DEFAULT_ORGANIZATION.topics;
};

const normalizeDemoOrganization = (organization) => {
  if (!organization) return organization;
  const topics = Array.isArray(organization.topics) ? organization.topics : [];
  // Only auto-migrate the classic 4-topic math seed — never wipe a customized
  // catalog. DEMO_TOPICS itself includes "Algebra", so a "some old math" check
  // would permanently lock the list and make Settings → Tags feel broken.
  const looksLikeLegacyMathCatalog =
    topics.length > 0 && topics.every((topic) => OLD_MATH_TOPICS.has(topic));
  const migratedTopics = !topics.length || looksLikeLegacyMathCatalog ? DEMO_TOPICS : topics;
  const subject = organization.tagGroups?.subject;
  const subjectList = Array.isArray(subject) ? subject : [];
  const subjectLooksLegacy =
    subjectList.length > 0 && subjectList.every((topic) => OLD_MATH_TOPICS.has(topic));
  const migratedSubject =
    !subjectList.length || subjectLooksLegacy ? migratedTopics : subjectList;
  return {
    ...organization,
    // No hardcoded org-name masking: the demo API already returns demo-branded
    // organization data, so real workspace names never reach the demo client.
    topics: migratedTopics,
    tagGroups: {
      ...(organization.tagGroups || {}),
      subject: migratedSubject,
    },
  };
};

const resolveThemePalettes = (source = {}) => {
  const baseTheme = source.theme || source;
  return {
    light: { ...DEFAULT_LIGHT_THEME, ...baseTheme, ...(source.lightTheme || {}) },
    dark: { ...DEFAULT_DARK_THEME, ...(source.darkTheme || {}) },
  };
};

export const THEME_OVERRIDE_STORAGE_KEY = 'prose_theme_override';
export const CUSTOM_THEME_STORAGE_KEY = 'prose_custom_theme';

export const readStoredThemeOverride = () => {
  try {
    const raw = localStorage.getItem(THEME_OVERRIDE_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

export const writeStoredThemeOverride = (override) => {
  try {
    if (override && typeof override === 'object' && Object.keys(override).length) {
      localStorage.setItem(THEME_OVERRIDE_STORAGE_KEY, JSON.stringify(override));
    } else {
      localStorage.removeItem(THEME_OVERRIDE_STORAGE_KEY);
      localStorage.removeItem(CUSTOM_THEME_STORAGE_KEY);
    }
  } catch {}
};

/** Merge personal themeOverride (lightTheme and darkTheme) onto an organization theme source. */
export const mergePersonalThemeOverride = (organization, themeOverride) => {
  if (!organization && !themeOverride) return organization;
  const baseOrg = organization || DEFAULT_ORGANIZATION;
  const lightOverride =
    themeOverride && typeof themeOverride === 'object' && !Array.isArray(themeOverride)
      ? themeOverride.lightTheme || (!themeOverride.darkTheme ? themeOverride : null)
      : null;
  const darkOverride =
    themeOverride && typeof themeOverride === 'object' && !Array.isArray(themeOverride)
      ? themeOverride.darkTheme || (!themeOverride.lightTheme ? themeOverride : null)
      : null;
  const cleanLight =
    lightOverride && typeof lightOverride === 'object' && !Array.isArray(lightOverride)
      ? Object.fromEntries(
          Object.entries(lightOverride).filter(([, value]) => HEX6_RE.test(String(value || '')))
        )
      : {};
  const cleanDark =
    darkOverride && typeof darkOverride === 'object' && !Array.isArray(darkOverride)
      ? Object.fromEntries(
          Object.entries(darkOverride).filter(([, value]) => HEX6_RE.test(String(value || '')))
        )
      : {};
  if (!Object.keys(cleanLight).length && !Object.keys(cleanDark).length) return organization;

  const customizedKeys = new Set([
    ...Object.keys(cleanLight),
    ...Object.keys(cleanDark),
  ]);

  const mergedLight = { ...(baseOrg.lightTheme || {}), ...cleanLight };
  const mergedDark = {
    ...(baseOrg.darkTheme || {}),
    ...(cleanLight.sidebarColor && !cleanDark.sidebarColor ? { sidebarColor: cleanLight.sidebarColor } : {}),
    ...(cleanLight.ctaColor && !cleanDark.ctaColor ? { ctaColor: cleanLight.ctaColor } : {}),
    ...(cleanLight.ctaTextColor && !cleanDark.ctaTextColor ? { ctaTextColor: cleanLight.ctaTextColor } : {}),
    ...cleanDark,
  };

  return {
    ...baseOrg,
    _customizedKeys: customizedKeys,
    lightTheme: mergedLight,
    darkTheme: mergedDark,
    theme: { ...(baseOrg.theme || baseOrg.lightTheme || {}), ...cleanLight },
  };
};

const cleanPalette = (palette, defaults) =>
  Object.fromEntries(
    Object.keys(defaults).map((key) => [
      key,
      /^#[0-9a-fA-F]{6}$/.test(String(palette[key] || '')) ? palette[key] : defaults[key],
    ])
  );

// The sidebar ink follows the sidebar fill. Branding lets a manager pick any
// background, but --sidebar-text and its siblings were hand-tuned per mode, so
// a dark sidebar kept light-mode grey ink and every nav label dropped to
// roughly 2.4:1. Derive one ink from the chosen fill and let the stylesheet
// build every tone from it.
//
// The ink is pure black or pure white — never a grey and never a tinted
// near-black — and it is whichever of the two measures higher contrast against
// the fill. NOT a luminance threshold: mid-tones are exactly where a fixed
// threshold picks the worse of the two. Hierarchy inside the sidebar comes
// from size, weight and tracking, never from dimming the text. bestInkContrast
// is exported so Settings can refuse a fill that cannot carry readable text.
export const SIDEBAR_INKS = ['#FFFFFF', '#000000'];

const sidebarLuminance = (sidebarHex) => {
  const hex = HEX6_RE.test(String(sidebarHex || '').trim()) ? sidebarHex : DEFAULT_LIGHT_THEME.sidebarColor;
  const [r, g, b] = hexToRgb(hex);
  return relativeLuminance(r, g, b);
};

export const contrastRatio = (luminanceA, luminanceB) => {
  const hi = Math.max(luminanceA, luminanceB);
  const lo = Math.min(luminanceA, luminanceB);
  return (hi + 0.05) / (lo + 0.05);
};

// Best contrast available for text on this fill, as a WCAG ratio.
export const bestInkContrast = (sidebarHex) => {
  const bg = sidebarLuminance(sidebarHex);
  return Math.max(
    ...SIDEBAR_INKS.map((ink) => {
      const [r, g, b] = hexToRgb(ink);
      return contrastRatio(relativeLuminance(r, g, b), bg);
    })
  );
};

export const deriveSidebarInk = (sidebarHex) => {
  const bg = sidebarLuminance(sidebarHex);
  return SIDEBAR_INKS.reduce((best, ink) => {
    const [r, g, b] = hexToRgb(ink);
    const ratio = contrastRatio(relativeLuminance(r, g, b), bg);
    return ratio > best.ratio ? { ink, ratio } : best;
  }, { ink: SIDEBAR_INKS[0], ratio: -1 }).ink;
};

const applyThemeToDocument = (source = {}) => {
  const root = document.documentElement;
  const { light, dark } = resolveThemePalettes(source);
  const next =
    root.classList.contains('dark') || root.dataset.theme === 'dark'
      ? cleanPalette(dark, DEFAULT_DARK_THEME)
      : cleanPalette(light, DEFAULT_LIGHT_THEME);

  // Set org and personal customized CSS variables on :root (document.documentElement)
  root.style.setProperty('--org-primary', next.primaryColor);
  root.style.setProperty('--brand-blue', next.primaryColor);
  root.style.setProperty('--color-primary', next.primaryColor);
  root.style.setProperty('--org-accent', next.accentColor);
  root.style.setProperty('--color-accent', next.accentColor);
  root.style.setProperty('--color-accent-subtle', `${next.accentColor}1F`);
  root.style.setProperty('--org-sidebar', next.sidebarColor);
  root.style.setProperty('--sidebar-bg', next.sidebarColor);
  root.style.setProperty('--linear-sidebar', next.sidebarColor);
  root.style.setProperty('--sidebar-ink', deriveSidebarInk(next.sidebarColor));
  const ctaTextColor =
    next.ctaTextColor && next.ctaTextColor !== DEFAULT_LIGHT_THEME.ctaTextColor
      ? next.ctaTextColor
      : deriveSidebarInk(next.ctaColor) === '#FFFFFF'
        ? '#FFFFFF'
        : '#003B5C';
  root.style.setProperty('--org-cta', next.ctaColor);
  root.style.setProperty('--org-cta-text', ctaTextColor);
  root.style.setProperty('--color-cta-bg', next.ctaColor);
  root.style.setProperty('--color-cta-text', ctaTextColor);
  root.style.setProperty('--sidebar-active-bar', next.ctaColor || next.primaryColor);
  root.style.setProperty('--background-color-accent-primary', next.ctaColor || next.accentColor);

  // Hover/subtle companions derived from the picked accent
  for (const [token, value] of Object.entries(deriveAccentTokens(next.accentColor))) {
    root.style.setProperty(token, value);
  }

  // Branding used to recolor only the accent/sidebar/CTA. Surface ramp
  // values are preserved from hand-tuned tokens in tokens.css (deep obsidian
  // dark and crisp paper light) unless explicitly customized in the palette.
  const isDark = root.classList.contains('dark') || root.dataset.theme === 'dark';
  const defaults = isDark ? DEFAULT_DARK_THEME : DEFAULT_LIGHT_THEME;
  const activePalette = isDark
    ? source.darkTheme || source.theme || source
    : source.lightTheme || source.theme || source;
  const isExplicit = (key) =>
    Boolean(
      source?._customizedKeys?.has?.(key) ||
      (HEX6_RE.test(String(activePalette?.[key] || '')) &&
        activePalette[key].toUpperCase() !== defaults[key]?.toUpperCase()) ||
      (next[key] && next[key].toUpperCase() !== defaults[key]?.toUpperCase())
    );

  const pick = (key) => (isExplicit(key) && next[key] ? next[key] : null);

  const bg = pick('backgroundColor');
  const surface = pick('surfaceColor');
  const text = pick('textColor');
  const textMuted = pick('textMutedColor');
  const border = pick('borderColor');

  const rampTokens = {
    '--color-bg': bg,
    '--linear-canvas': bg,
    '--linear-panel': bg || surface,
    '--background-color-layer-1': bg,
    '--color-surface': surface,
    '--color-surface-2': pick('surface2Color') || surface,
    '--color-surface-offset': pick('surfaceOffsetColor') || surface,
    '--background-color-layer-2': surface,
    '--color-divider': pick('dividerColor'),
    '--color-border': border,
    '--linear-border': border,
    '--color-text': text,
    '--text-primary': text,
    '--color-text-muted': textMuted,
    '--text-secondary': textMuted,
    '--color-text-faint': pick('textFaintColor') || textMuted,
    '--color-cta-hover': next.ctaHoverColor && next.ctaHoverColor !== defaults.ctaHoverColor ? next.ctaHoverColor : null,
  };
  for (const [token, value] of Object.entries(rampTokens)) {
    if (value) root.style.setProperty(token, value);
    else root.style.removeProperty(token);
  }

  // Pre-hydrate cache: save active custom theme properties to localStorage so
  // index.html can apply them before the first paint on future loads without flash.
  try {
    const customized = Boolean(source && typeof source === 'object' && Object.keys(source).length > 0);
    if (customized) {
      const persistedVars = {
        '--org-primary': next.primaryColor,
        '--brand-blue': next.primaryColor,
        '--color-primary': next.primaryColor,
        '--org-accent': next.accentColor,
        '--color-accent': next.accentColor,
        '--color-accent-subtle': `${next.accentColor}1F`,
        '--org-sidebar': next.sidebarColor,
        '--sidebar-bg': next.sidebarColor,
        '--linear-sidebar': next.sidebarColor,
        '--sidebar-ink': deriveSidebarInk(next.sidebarColor),
        '--org-cta': next.ctaColor,
        '--org-cta-text': ctaTextColor,
        '--color-cta-bg': next.ctaColor,
        '--color-cta-text': ctaTextColor,
        '--sidebar-active-bar': next.ctaColor || next.primaryColor,
        '--background-color-accent-primary': next.ctaColor || next.accentColor,
      };
      for (const [token, value] of Object.entries(deriveAccentTokens(next.accentColor))) {
        persistedVars[token] = value;
      }
      for (const [token, value] of Object.entries(rampTokens)) {
        if (value) persistedVars[token] = value;
      }
      localStorage.setItem(CUSTOM_THEME_STORAGE_KEY, JSON.stringify(persistedVars));
    } else {
      localStorage.removeItem(CUSTOM_THEME_STORAGE_KEY);
    }
  } catch {}
};

export const ConfigProvider = ({ children }) => {
  const { isDemo, demoOrganization } = useDemo();
  const { user } = useAuth();
  const userRef = useRef(user);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  const activeThemeRef = useRef(DEFAULT_ORGANIZATION);
  const orgThemeRef = useRef(DEFAULT_ORGANIZATION);
  const activeOverrideRef = useRef(readStoredThemeOverride());
  const [config, setConfig] = useState({
    appName: 'P.R.O.S.E.',
    topics: DEFAULT_ORGANIZATION.topics,
    organization: DEFAULT_ORGANIZATION,
    problemIdPolicies: [
      'global_number',
      'initials_sequence',
      'topic_sequence',
      'author_name_sequence',
      'round_slot',
    ],
    examTypes: DEFAULT_ORGANIZATION.answerTypes,
  });
  const [loading, setLoading] = useState(true);

  const applyTheme = useCallback((source = activeThemeRef.current) => {
    activeThemeRef.current = source;
    applyThemeToDocument(source);
  }, []);

  const applyOrgThemeWithPersonalOverride = useCallback(
    (organization, explicitOverride) => {
      const org = organization || orgThemeRef.current || DEFAULT_ORGANIZATION;
      orgThemeRef.current = org;

      // explicitOverride takes precedence; then user profile; then active override from memory/storage
      const override =
        explicitOverride !== undefined
          ? explicitOverride
          : userRef.current?.preferences?.themeOverride || activeOverrideRef.current || readStoredThemeOverride();

      if (explicitOverride !== undefined) {
        activeOverrideRef.current = explicitOverride;
        writeStoredThemeOverride(explicitOverride);
      } else if (userRef.current?.preferences?.themeOverride) {
        activeOverrideRef.current = userRef.current.preferences.themeOverride;
        writeStoredThemeOverride(userRef.current.preferences.themeOverride);
      }

      applyTheme(mergePersonalThemeOverride(org, override));
    },
    [applyTheme]
  );

  // Pre-apply stored theme immediately on mount if present
  useEffect(() => {
    const stored = readStoredThemeOverride();
    if (stored) {
      applyOrgThemeWithPersonalOverride(orgThemeRef.current, stored);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refresh = async () => {
    setLoading(true);
    try {
      const response = await api.get('/config');
      // Prefer the live /config payload (demo PATCH updates that state). Falling
      // back to the frozen demoSession.organization made Settings → Tags look
      // like sticky defaults that never saved.
      const rawOrg =
        response.data.organization ||
        (isDemo && demoOrganization ? demoOrganization : null) ||
        DEFAULT_ORGANIZATION;
      const organization = isDemo ? normalizeDemoOrganization(rawOrg) : rawOrg;
      // Topic unification: the manager-edited tag groups (tagGroups.subject)
      // are the single source for every topic dropdown/filter. Fall back to
      // the flat `topics` list, then the defaults — so editing either the
      // "Tag groups" or "Manage formats and tags" setting is reflected in
      // Write / Add-Problems / Inventory / Testsolving immediately.
      const topics = orgTopics(organization, response.data.topics);
      // Workspace notation reaches every KaTeX render from here: the registry is
      // module state, so a macro saved in Settings applies without a reload.
      setWorkspaceMacros(organization?.settings?.latexMacros || []);
      setConfig({
        ...response.data,
        organization,
        topics,
        tagGroups: organization.tagGroups || {},
      });
      applyOrgThemeWithPersonalOverride(organization, userRef.current?.preferences?.themeOverride);
    } catch {
      const rawOrg =
        (isDemo && demoOrganization ? demoOrganization : null) || DEFAULT_ORGANIZATION;
      const organization = isDemo ? normalizeDemoOrganization(rawOrg) : rawOrg;
      setConfig((prev) => ({
        ...prev,
        organization,
        topics: orgTopics(organization),
        tagGroups: organization.tagGroups || {},
      }));
      applyOrgThemeWithPersonalOverride(organization, userRef.current?.preferences?.themeOverride);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDemo, demoOrganization?.id]);

  // Re-apply when personal themeOverride changes (or user logs in/out).
  useEffect(() => {
    if (!orgThemeRef.current) return;
    if (user?.preferences?.themeOverride !== undefined) {
      applyOrgThemeWithPersonalOverride(orgThemeRef.current, user.preferences.themeOverride);
    }
  }, [user?.id, user?.preferences?.themeOverride, applyOrgThemeWithPersonalOverride]);

  useEffect(() => {
    const observer = new MutationObserver(() => applyTheme(activeThemeRef.current));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    });
    return () => observer.disconnect();
  }, [applyTheme]);

  useEffect(() => {
    const handleAuthChanged = () => refresh();
    window.addEventListener('prose:auth-changed', handleAuthChanged);
    return () => window.removeEventListener('prose:auth-changed', handleAuthChanged);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDemo]);

  const value = useMemo(
    () => ({
      ...config,
      organization: config.organization || DEFAULT_ORGANIZATION,
      topics: config.topics || DEFAULT_ORGANIZATION.topics,
      loading,
      refresh,
      applyTheme,
      applyOrgThemeWithPersonalOverride,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [config, loading, applyTheme, applyOrgThemeWithPersonalOverride]
  );

  return <ConfigContext.Provider value={value}>{children}</ConfigContext.Provider>;
};

export const useConfig = () => {
  const context = useContext(ConfigContext);
  if (!context) throw new Error('useConfig must be used within ConfigProvider');
  return context;
};

/* Same context, but null outside a provider. For surfaces that must still
   render in isolation (unit tests, embeds) and simply fall back to defaults. */
export const useOptionalConfig = () => useContext(ConfigContext);
