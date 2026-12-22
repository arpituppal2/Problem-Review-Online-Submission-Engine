// G7 responsive sweep. Requires a running API (localhost:5000) and Vite
// (localhost:5173). It enters the real demo workspace, walks the primary
// workflows at every requested width, and reports measurable layout claims.
// It does not take screenshots; the evidence is DOM geometry from Chromium.
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const BASE = process.env.G7_BASE || 'http://127.0.0.1:5173';
const OUT = process.env.G7_OUT || '/tmp/prose-g7-responsive.json';
const WIDTHS = (process.env.G7_WIDTHS || '320,375,390,414,768,1024,1280,1440,1536')
  .split(',')
  .map(Number);
const HEIGHTS = { 320: 568, 375: 667, 390: 844, 414: 896, 768: 1024, 1024: 768, 1280: 800, 1440: 900, 1536: 960 };

const PUBLIC_PATHS = ['/', '/pricing', '/signup', '/login', '/contact', '/security'];
const WORKFLOW_PATHS = [
  '/home',
  '/inbox',
  '/write',
  '/exams',
  '/exams/exam-1',
  '/review',
  '/review/I-0002',
  '/exams/exam-1/testsolve',
  '/exams/exam-1/testsolve/results',
  '/settings',
  '/home?scout=1',
  '/write?scout=1',
];

const readLayout = (page) =>

  page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const phone = vw <= 600;
    const target = phone ? 48 : 44;
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return (
        r.width > 0 &&
        r.height > 0 &&
        s.display !== 'none' &&
        s.visibility !== 'hidden' &&
        Number(s.opacity || 1) > 0
      );
    };
    const label = (el) =>
      `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${
        el.className && typeof el.className === 'string'
          ? `.${el.className.trim().split(/\s+/).slice(0, 3).join('.')}`
          : ''
      }`;
    const inScroller = (el) => {
      let node = el.parentElement;
      while (node && node !== document.body) {
        const s = getComputedStyle(node);
        if (s.overflowX === 'auto' || s.overflowX === 'scroll') return true;
        node = node.parentElement;
      }
      return false;
    };
    const intentionallyHidden = (el) => {
      const cls = typeof el.className === 'string' ? el.className : '';
      return (
        cls.includes('sr-only') ||
        cls.includes('katex-mathml') ||
        cls.includes('decrypt-text-wrapper')
      );
    };
    // A single-line or line-clamped label that ends in an ellipsis is a
    // deliberate design truncation, not accidental clipping. Keep the
    // assertion for labels that overflow without a truncation contract.
    const intentionallyTruncated = (el) => {
      const s = getComputedStyle(el);
      return s.textOverflow === 'ellipsis' || (s.webkitLineClamp && s.webkitLineClamp !== 'none');
    };
    const all = [...document.querySelectorAll('body *')].filter(visible);
    const outside = all
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ el, r }) => (r.right > vw + 1 || r.left < -1) && !inScroller(el))
      .map(({ el, r }) => ({
        el: label(el),
        left: Math.round(r.left),
        right: Math.round(r.right),
        width: Math.round(r.width),
      }))
      .slice(0, 20);
    const clipped = all
      .filter((el) => {
        const s = getComputedStyle(el);
        return (
          (s.overflowX === 'hidden' || s.overflow === 'hidden') &&
          el.scrollWidth > el.clientWidth + 2 &&
          (el.innerText || '').trim().length > 0 &&
          !intentionallyHidden(el) &&
          !intentionallyTruncated(el)
        );
      })
      .map((el) => ({
        el: label(el),
        client: el.clientWidth,
        scroll: el.scrollWidth,
        text: (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 80),
      }))
      .slice(0, 20);
    const controls = [
      ...document.querySelectorAll(
        'button, [role="button"], input, select, textarea, .v2-fl, .v2-mobile-nav-toggle, .v2-hdr .ib'
      ),
    ]
      .filter(visible)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return {
          el: label(el),
          w: Math.round(r.width),
          h: Math.round(r.height),
          text: (el.getAttribute('aria-label') || el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 50),
        };
      })
      .filter((x) => x.w < target || x.h < target)
      .slice(0, 30);
    const panel = document.querySelector('.v2-panel');
    const side = document.querySelector('.v2-side');
    const header = document.querySelector('.v2-hdr');
    const floaters = document.querySelector('.v2-floaters');
    const dock = document.querySelector('.v2-scout-dock, .v2-scout');
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) };
    };
    return {
      vw,
      vh,
      target,
      docOverflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - vw,
      bodyOverflowX: getComputedStyle(document.body).overflowX,
      outside,
      clipped,
      controls,
      panel: rect(panel),
      panelScroll: panel ? { client: panel.clientWidth, scroll: panel.scrollWidth } : null,
      side: rect(side),
      header: rect(header),
      floaters: rect(floaters),
      dock: rect(dock),
      hasHorizontalScroller: [...document.querySelectorAll('*')].some((el) => {
        const s = getComputedStyle(el);
        return (s.overflowX === 'auto' || s.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 2;
      }),
    };
  });

const dismissTour = async (page) => {
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.isVisible().catch(() => false)) await skip.click();
  await page.waitForTimeout(200);
};

const browser = await chromium.launch();
const results = [];
const publicContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await publicContext.addInitScript(() => localStorage.setItem('prose:v2', '1'));
const publicPage = await publicContext.newPage();
for (const width of WIDTHS) {
  await publicPage.setViewportSize({ width, height: HEIGHTS[width] || 900 });
  for (const path of PUBLIC_PATHS) {
    await publicPage.goto(`${BASE}${path}`, { waitUntil: 'networkidle' });
    results.push({ width, path, kind: 'public', ...(await readLayout(publicPage)) });
  }
}
await publicContext.close();

const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
page.on('pageerror', (error) => results.push({ width: 'setup', path: 'pageerror', error: error.message }));
await page.goto(`${BASE}/?v2=1`);
await page.goto(`${BASE}/demo`);
await page.getByRole('button', { name: /try the live demo/i }).click();
await page.waitForURL(/\/home/, { timeout: 15000 });
await dismissTour(page);
for (const width of WIDTHS) {
  await page.setViewportSize({ width, height: HEIGHTS[width] || 900 });
  for (const path of WORKFLOW_PATHS) {
    await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' });
    await dismissTour(page);
    results.push({ width, path, kind: 'workflow', ...(await readLayout(page)) });
  }
}

await context.close();
await browser.close();
writeFileSync(OUT, JSON.stringify(results, null, 2));
const bad = results.filter((r) => r.docOverflow > 0 || (r.outside || []).length || (r.clipped || []).length);
console.log(JSON.stringify({ out: OUT, runs: results.length, bad: bad.length, failures: bad.slice(0, 12) }, null, 2));
