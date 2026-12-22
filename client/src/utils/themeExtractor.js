// themeExtractor.js — extracts dominant colors from an image / logo
// and generates harmonious, WCAG-accessible light and dark PROSE themes.

import { DEFAULT_LIGHT_THEME, DEFAULT_DARK_THEME } from './ConfigContext';

/**
 * Convert RGB (0-255) to hex string (#rrggbb)
 */
export const rgbToHex = (r, g, b) =>
  '#' + [r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');

/**
 * Convert Hex string (#rrggbb or #rgb) to RGB [r, g, b]
 */
export const hexToRgb = (hex) => {
  if (!hex || typeof hex !== 'string') return [0, 0, 0];
  const cleaned = hex.replace('#', '').trim();
  if (cleaned.length === 3) {
    return [
      parseInt(cleaned[0] + cleaned[0], 16),
      parseInt(cleaned[1] + cleaned[1], 16),
      parseInt(cleaned[2] + cleaned[2], 16),
    ];
  }
  if (cleaned.length === 6) {
    return [
      parseInt(cleaned.slice(0, 2), 16),
      parseInt(cleaned.slice(2, 4), 16),
      parseInt(cleaned.slice(4, 6), 16),
    ];
  }
  return [0, 0, 0];
};

/**
 * Convert RGB to HSL [h (0-360), s (0-1), l (0-1)]
 */
export const rgbToHsl = (r, g, b) => {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
      default:
        break;
    }
    h *= 60;
  }
  return [h, s, l];
};

/**
 * Convert HSL to Hex
 */
export const hslToHex = (h, s, l) => {
  h = ((h % 360) + 360) % 360;
  s = Math.max(0, Math.min(1, s));
  l = Math.max(0, Math.min(1, l));

  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0,
    g = 0,
    b = 0;

  if (0 <= h && h < 60) {
    r = c;
    g = x;
    b = 0;
  } else if (60 <= h && h < 120) {
    r = x;
    g = c;
    b = 0;
  } else if (120 <= h && h < 180) {
    r = 0;
    g = c;
    b = x;
  } else if (180 <= h && h < 240) {
    r = 0;
    g = x;
    b = c;
  } else if (240 <= h && h < 300) {
    r = x;
    g = 0;
    b = c;
  } else if (300 <= h && h < 360) {
    r = c;
    g = 0;
    b = x;
  }

  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
};

/**
 * Compute relative luminance
 */
export const relativeLuminance = (r, g, b) => {
  const [rs, gs, bs] = [r, g, b].map((c) => {
    c /= 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
};

/**
 * Contrast ratio between two hex colors
 */
export const getContrastRatio = (hex1, hex2) => {
  const [r1, g1, b1] = hexToRgb(hex1);
  const [r2, g2, b2] = hexToRgb(hex2);
  const l1 = relativeLuminance(r1, g1, b1);
  const l2 = relativeLuminance(r2, g2, b2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return ((lighter + 0.05) / (darker + 0.05)).toFixed(2);
};

/**
 * Generate full light and dark PROSE themes given primary (and optional accent) colors.
 */
export const generateThemeFromColors = (primaryHex, secondaryHex = null) => {
  const [pr, pg, pb] = hexToRgb(primaryHex);
  const [ph, ps, pl] = rgbToHsl(pr, pg, pb);



  // Determine light mode primary and accent
  const lightPrimary = primaryHex;
  // Ensure light accent has sufficient contrast on white (l <= 0.45)
  const lightAccent = pl > 0.5 ? hslToHex(ph, Math.max(0.6, ps), 0.38) : primaryHex;
  const lightAccentHover = pl > 0.5 ? hslToHex(ph, Math.max(0.6, ps), 0.28) : hslToHex(ph, ps, Math.max(0.15, pl - 0.1));

  // Determine the CTA colour: the secondary brand colour when it reads on the
  // dark ink, else the brand blue. The old gold fallback failed AA against its
  // own label on both canvases.
  const ctaColor = secondaryHex && getContrastRatio(secondaryHex, '#003B5C') >= 3.5 ? secondaryHex : '#2774AE';
  const ctaTextColor = getContrastRatio('#FFFFFF', ctaColor) > getContrastRatio('#0A1628', ctaColor) ? '#FFFFFF' : '#003B5C';
  const ctaHover = hslToHex(rgbToHsl(...hexToRgb(ctaColor))[0], 0.9, 0.45);

  // Background and surfaces for light mode (subtly tinted with brand hue)
  const lightBg = hslToHex(ph, Math.min(0.2, ps * 0.3), 0.98);
  const lightSurface2 = hslToHex(ph, Math.min(0.2, ps * 0.3), 0.95);
  const lightSurfaceOffset = hslToHex(ph, Math.min(0.2, ps * 0.3), 0.92);
  const lightDivider = hslToHex(ph, Math.min(0.25, ps * 0.35), 0.90);
  const lightBorder = hslToHex(ph, Math.min(0.25, ps * 0.35), 0.84);
  const lightSidebar = pl < 0.45 ? primaryHex : hslToHex(ph, Math.min(0.4, ps), 0.18);

  const lightTheme = {
    primaryColor: lightPrimary,
    accentColor: lightAccent,
    accentHoverColor: lightAccentHover,
    sidebarColor: lightSidebar,
    ctaColor,
    ctaTextColor,
    ctaHoverColor: ctaHover,
    backgroundColor: lightBg,
    surfaceColor: '#FFFFFF',
    surface2Color: lightSurface2,
    surfaceOffsetColor: lightSurfaceOffset,
    dividerColor: lightDivider,
    borderColor: lightBorder,
    textColor: '#0A1628',
    textMutedColor: '#2C4A6E',
    textFaintColor: '#4A6B8A',
    textInverseColor: '#FFFFFF',
  };

  // Dark mode (harmonious deep navy/slate tinted with brand hue)
  const darkBg = hslToHex(ph, Math.min(0.45, ps * 0.5), 0.13);
  const darkSurface = hslToHex(ph, Math.min(0.4, ps * 0.45), 0.17);
  const darkSurface2 = hslToHex(ph, Math.min(0.4, ps * 0.45), 0.20);
  const darkSurfaceOffset = hslToHex(ph, Math.min(0.4, ps * 0.45), 0.23);
  const darkDivider = hslToHex(ph, Math.min(0.35, ps * 0.4), 0.27);
  const darkBorder = hslToHex(ph, Math.min(0.35, ps * 0.4), 0.35);
  const darkSidebar = hslToHex(ph, Math.min(0.5, ps * 0.6), 0.09);

  const darkPrimary = hslToHex(ph, Math.min(0.7, Math.max(0.4, ps)), 0.82);
  const darkAccent = hslToHex(ph, Math.min(0.8, Math.max(0.5, ps)), 0.72);
  const darkAccentHover = hslToHex(ph, Math.min(0.8, Math.max(0.5, ps)), 0.80);

  const darkTheme = {
    primaryColor: darkPrimary,
    accentColor: darkAccent,
    accentHoverColor: darkAccentHover,
    sidebarColor: darkSidebar,
    ctaColor,
    ctaTextColor: '#0F1D33',
    ctaHoverColor: ctaHover,
    backgroundColor: darkBg,
    surfaceColor: darkSurface,
    surface2Color: darkSurface2,
    surfaceOffsetColor: darkSurfaceOffset,
    dividerColor: darkDivider,
    borderColor: darkBorder,
    textColor: '#D9E9F7',
    textMutedColor: '#A9C4DE',
    textFaintColor: '#7B9CC0',
    textInverseColor: darkBg,
  };

  return { light: lightTheme, dark: darkTheme };
};

/**
 * Extracts dominant and vibrant colors from an image source (URL, data URL, or File).
 * Returns a promise resolving to { colors: string[], suggestedTheme: { light, dark } }
 */
export const extractPaletteFromImage = (imageSrc) =>
  new Promise((resolve) => {
    if (!imageSrc) {
      resolve({
        colors: [DEFAULT_LIGHT_THEME.primaryColor, DEFAULT_LIGHT_THEME.ctaColor],
        suggestedTheme: { light: DEFAULT_LIGHT_THEME, dark: DEFAULT_DARK_THEME },
      });
      return;
    }

    const img = new Image();
    img.crossOrigin = 'Anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const size = 64;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          throw new Error('Canvas 2D context not available');
        }

        ctx.drawImage(img, 0, 0, size, size);
        const imgData = ctx.getImageData(0, 0, size, size).data;

        // Color quantization / bucketing
        const colorCounts = new Map();

        for (let i = 0; i < imgData.length; i += 4) {
          const r = imgData[i];
          const g = imgData[i + 1];
          const b = imgData[i + 2];
          const a = imgData[i + 3];

          // Skip transparent or near-transparent pixels
          if (a < 128) continue;

          // Skip pure background whites or near-whites
          if (r > 242 && g > 242 && b > 242) continue;

          // Quantize to reduce noise (step of 16)
          const qr = Math.round(r / 16) * 16;
          const qg = Math.round(g / 16) * 16;
          const qb = Math.round(b / 16) * 16;

          const [, s, l] = rgbToHsl(qr, qg, qb);

          // Weight saturated & medium lightness pixels higher than flat black/grey
          let weight = 1 + s * 3;
          if (l < 0.08 || l > 0.92) weight *= 0.3; // downweight extreme black/white

          const hex = rgbToHex(qr, qg, qb);
          colorCounts.set(hex, (colorCounts.get(hex) || 0) + weight);
        }

        // Sort by weighted frequency
        const sortedColors = Array.from(colorCounts.entries())
          .sort((a, b) => b[1] - a[1])
          .map(([hex]) => hex);

        if (sortedColors.length === 0) {
          // Fallback if image was all white or transparent
          sortedColors.push(DEFAULT_LIGHT_THEME.primaryColor);
        }

        // Find dominant vibrant primary color and a distinct secondary color
        const primaryColor = sortedColors[0];
        const [pr, pg, pb] = hexToRgb(primaryColor);
        const [ph] = rgbToHsl(pr, pg, pb);

        let secondaryColor = null;
        for (let i = 1; i < sortedColors.length; i++) {
          const candidate = sortedColors[i];
          const [cr, cg, cb] = hexToRgb(candidate);
          const [ch, cs] = rgbToHsl(cr, cg, cb);
          // Check hue difference or contrast
          const hueDiff = Math.abs(ph - ch);
          if (hueDiff > 25 || cs > 0.4) {
            secondaryColor = candidate;
            break;
          }
        }

        const suggestedTheme = generateThemeFromColors(primaryColor, secondaryColor);
        const colors = [primaryColor, secondaryColor, ...sortedColors.slice(1, 4)].filter(Boolean);

        resolve({
          colors: Array.from(new Set(colors)),
          suggestedTheme,
        });
      } catch (err) {
        resolve({
          colors: [DEFAULT_LIGHT_THEME.primaryColor, DEFAULT_LIGHT_THEME.ctaColor],
          suggestedTheme: { light: DEFAULT_LIGHT_THEME, dark: DEFAULT_DARK_THEME },
        });
      }
    };

    img.onerror = () => {
      resolve({
        colors: [DEFAULT_LIGHT_THEME.primaryColor, DEFAULT_LIGHT_THEME.ctaColor],
        suggestedTheme: { light: DEFAULT_LIGHT_THEME, dark: DEFAULT_DARK_THEME },
      });
    };

    img.src = imageSrc;
  });
