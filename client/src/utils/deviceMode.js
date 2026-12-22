/**
 * Device mode detection for PROSE 5-mode responsive engine:
 * 1. laptop: Desktop / Laptop screens (>= 1025px landscape with non-coarse pointer or >= 1280px)
 * 2. tablet-horizontal: Tablet landscape (e.g. iPad 10.2", 11", 12.9" landscape: 768px-1200px)
 * 3. tablet-vertical: Tablet portrait (e.g. iPad portrait: 601px-1024px portrait)
 * 4. phone-horizontal: Phone landscape (short height <= 540px in landscape)
 * 5. phone-vertical: Phone portrait (<= 600px portrait)
 */

export function getDeviceMode() {
  if (typeof window === 'undefined') return 'laptop';

  const w = window.innerWidth;
  const h = window.innerHeight;
  const isLandscape = (window.matchMedia && window.matchMedia('(orientation: landscape)').matches) || w > h;
  const isTouch = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
    Boolean(typeof navigator !== 'undefined' && navigator.maxTouchPoints && navigator.maxTouchPoints > 0);

  // 1. Phone horizontal: short height landscape or narrow touch device landscape
  if (isLandscape && (h <= 540 || (w <= 920 && isTouch && h <= 600))) {
    return 'phone-horizontal';
  }

  // 2. Phone vertical: narrow portrait width <= 600px
  if (!isLandscape && w <= 600) {
    return 'phone-vertical';
  }

  // 3. Tablet horizontal: touch device or tablet viewport in landscape
  if (isLandscape && (isTouch || w < 1280) && w >= 768) {
    return 'tablet-horizontal';
  }

  // 4. Tablet vertical: portrait mode between 601px and 1024px
  if (!isLandscape && w > 600 && w <= 1024) {
    return 'tablet-vertical';
  }

  // 5. Laptop: default for large screens / desktop
  if (w >= 1025 && !isTouch) {
    return 'laptop';
  }

  return isLandscape ? 'tablet-horizontal' : 'tablet-vertical';
}

export function syncDeviceModeAttributes(mode) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const app = document.querySelector('.v2-app');

  const orientation = mode.includes('horizontal') || mode === 'laptop' ? 'horizontal' : 'vertical';
  const deviceType = mode.startsWith('phone') ? 'phone' : mode.startsWith('tablet') ? 'tablet' : 'laptop';

  root.setAttribute('data-device-mode', mode);
  root.setAttribute('data-device-type', deviceType);
  root.setAttribute('data-orientation', orientation);

  if (app) {
    app.setAttribute('data-device-mode', mode);
    app.setAttribute('data-device-type', deviceType);
    app.setAttribute('data-orientation', orientation);
  }
}
