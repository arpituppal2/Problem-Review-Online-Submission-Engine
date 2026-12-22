// Tag colour families. The ids match the badge classes in Inventory.css and
// the values are the swatch/preview colours used by Settings.
export const TAG_COLOR_OPTIONS = [
  {
    id: 'algebra',
    label: 'Blue',
    ink: '#1a5c8c',
    bg: 'rgba(39, 116, 174, 0.09)',
    line: 'rgba(39, 116, 174, 0.22)',
    swatch: '#2774ae',
  },
  {
    id: 'geometry',
    label: 'Green',
    ink: '#155d39',
    bg: 'rgba(25, 114, 71, 0.09)',
    line: 'rgba(25, 114, 71, 0.22)',
    swatch: '#197247',
  },
  {
    id: 'number-theory',
    label: 'Purple',
    ink: '#633674',
    bg: 'rgba(122, 78, 140, 0.09)',
    line: 'rgba(122, 78, 140, 0.22)',
    swatch: '#7a4e8c',
  },
  {
    id: 'combinatorics',
    label: 'Amber',
    ink: '#a85805',
    bg: 'rgba(217, 119, 6, 0.09)',
    line: 'rgba(217, 119, 6, 0.22)',
    swatch: '#d97706',
  },
  {
    id: 'proof',
    label: 'Indigo',
    ink: '#4338ca',
    bg: 'rgba(79, 70, 229, 0.09)',
    line: 'rgba(79, 70, 229, 0.22)',
    swatch: '#4f46e5',
  },
  {
    id: 'puzzle',
    label: 'Teal',
    ink: '#0f766e',
    bg: 'rgba(13, 148, 136, 0.09)',
    line: 'rgba(13, 148, 136, 0.22)',
    swatch: '#0d9488',
  },
];

const COLOR_IDS = new Set(TAG_COLOR_OPTIONS.map((option) => option.id));
const OPTION_BY_ID = Object.fromEntries(TAG_COLOR_OPTIONS.map((option) => [option.id, option]));

// Custom colours are stored as six-digit hex strings beside the palette ids, so
// a workspace keeps its choice without a second field or a server migration.
const HEX_PATTERN = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

export const normalizeHex = (value) => {
  const match = HEX_PATTERN.exec(String(value ?? '').trim());
  if (!match) return null;
  const digits = match[1].toLowerCase();
  const full = digits.length === 3 ? digits.split('').map((digit) => digit + digit).join('') : digits;
  return `#${full}`;
};

const hexToRgb = (hex) => {
  const normalized = normalizeHex(hex);
  return [1, 3, 5].map((offset) => parseInt(normalized.slice(offset, offset + 2), 16));
};

const rgbToHex = (rgb) =>
  `#${rgb.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`;

const linearChannel = (value) => {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
};

const luminance = (rgb) =>
  0.2126 * linearChannel(rgb[0]) + 0.7152 * linearChannel(rgb[1]) + 0.0722 * linearChannel(rgb[2]);

const contrast = (a, b) => {
  const first = luminance(a);
  const second = luminance(b);
  const [high, low] = first > second ? [first, second] : [second, first];
  return (high + 0.05) / (low + 0.05);
};

// The chip sits on a 10% tint of its own colour. Darken the picked colour until
// the 11px label clears WCAG AA against that exact tint instead of trusting
// the hue to be dark enough.
const readableInk = (rgb) => {
  const tint = rgb.map((value) => value * 0.1 + 255 * 0.9);
  let amount = 0;
  let candidate = rgb;
  while (contrast(candidate, tint) < 4.5 && amount < 0.92) {
    amount += 0.01;
    candidate = rgb.map((value) => value * (1 - amount));
  }
  return rgbToHex(candidate);
};

const CUSTOM_OPTIONS = new Map();

const customTagColorOption = (hex) => {
  if (CUSTOM_OPTIONS.has(hex)) return CUSTOM_OPTIONS.get(hex);
  const [r, g, b] = hexToRgb(hex);
  const option = {
    id: hex,
    label: 'Custom',
    ink: readableInk([r, g, b]),
    bg: `rgba(${r}, ${g}, ${b}, 0.1)`,
    line: `rgba(${r}, ${g}, ${b}, 0.26)`,
    swatch: hex,
    custom: true,
  };
  CUSTOM_OPTIONS.set(hex, option);
  return option;
};

// The original topic colours are the defaults, so existing workspaces keep
// their look until an admin deliberately changes one.
export const DEFAULT_TAG_COLORS = {
  Algebra: 'algebra',
  Geometry: 'geometry',
  'Number Theory': 'number-theory',
  Combinatorics: 'combinatorics',
  Proof: 'proof',
  Puzzle: 'puzzle',
};

export const isTagColor = (value) => COLOR_IDS.has(value) || Boolean(normalizeHex(value));

export const tagColorOption = (id) => {
  const preset = OPTION_BY_ID[id];
  if (preset) return preset;
  const hex = normalizeHex(id);
  return hex ? customTagColorOption(hex) : TAG_COLOR_OPTIONS[0];
};

const hashTag = (tag) => {
  let hash = 2166136261;
  for (let index = 0; index < tag.length; index += 1) {
    hash ^= tag.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

// Explicit admin choice wins, then the familiar default for the seeded topics,
// then a stable colour derived from the tag name. New tags arrive here with a
// server-assigned colour; the hash is the offline/demo fallback.
export const resolveTagColor = (tag, tagColors = {}) => {
  const name = String(tag || '');
  const explicit = tagColors?.[name];
  if (COLOR_IDS.has(explicit)) return explicit;
  const explicitHex = normalizeHex(explicit);
  if (explicitHex) return explicitHex;
  if (DEFAULT_TAG_COLORS[name]) return DEFAULT_TAG_COLORS[name];
  return TAG_COLOR_OPTIONS[hashTag(name) % TAG_COLOR_OPTIONS.length].id;
};

export const saveableTagColors = (tags = [], tagColors = {}) =>
  Object.fromEntries(
    (Array.isArray(tags) ? tags : [])
      .map((tag) => String(tag || '').trim())
      .filter(Boolean)
      .map((tag) => [tag, resolveTagColor(tag, tagColors)])
  );
