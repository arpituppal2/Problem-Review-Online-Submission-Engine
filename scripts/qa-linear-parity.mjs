/*
  qa-linear-parity.mjs — measures PROSE's organizer surfaces against the Linear
  layout language, at the size the Linear reference screenshots were taken.

  Why measure instead of eyeball: "we look like Linear" is a claim about
  geometry — sidebar width, nav row height, topbar height, tab pill radius, row
  height, pane split, accent. Those are numbers, so a screenshot either agrees
  with them or it does not. This walks the surfaces a Linear user would compare
  (Issues, Projects, Reviews, Views, Teams, Settings), reads the numbers out of
  the live DOM, and prints them next to the reference values.

  The reference values are read off the attached Linear screenshots at their
  displayed scale, so treat them as ±4px rather than exact design tokens. The
  verdict column is therefore a band, not a pass/fail gate: MATCH is within 6px
  (or the same color), CLOSE within 12px, OFF beyond that.

  Starts its own Vite server in-process (this environment reaps detached
  background processes). The API must already be on :5000 for the demo session
  to mint — pass API=... to point elsewhere.

  Usage:
    node scripts/qa-linear-parity.mjs
    QA_PORT=5301 node scripts/qa-linear-parity.mjs
*/

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const CLIENT_DIR = path.join(ROOT, 'client');
const PORT = Number(process.env.QA_PORT ?? 5244);
const OUT_DIR = path.join(ROOT, 'artifacts/linear-parity');
const VIEWPORT = { width: 1600, height: 1000 };

/* Linear reference values, read off the screenshots at 1600x1000. */
const LINEAR = {
  sidebarWidth: 198,
  sidebarBg: [249, 249, 248],
  contentBg: [255, 255, 255],
  navRowHeight: 30,
  navLabelSize: 13,
  navActiveRadius: 6,
  topbarHeight: 48,
  tabHeight: 24,
  tabRadius: 8,
  listRowHeight: 44,
  splitLeftFraction: 0.29,
  accent: [94, 106, 210], // #5E6AD2
};

/* PROSE surface -> the Linear screen it is the counterpart of. */
const SURFACES = [
  { id: 'dashboard', path: '/workspace/dashboard', linear: 'Team Home (Overview tab)' },
  { id: 'inventory', path: '/workspace/inventory', linear: 'Issues (status-grouped list)' },
  { id: 'exams', path: '/workspace/exams', linear: 'Projects (list + pills + New X)' },
  { id: 'feedback', path: '/workspace/feedback', linear: 'Reviews (split pane, tabs)' },
  { id: 'library', path: '/workspace/library', linear: 'Views (tabbed list)' },
  { id: 'admin', path: '/workspace/admin', linear: 'Teams / Members table' },
  { id: 'settings', path: '/workspace/settings', linear: 'Settings (two-level detail)' },
];

const parseRgb = (value) => {
  const m = String(value || '').match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const [r, g, b] = m[1].split(',').map((n) => Math.round(parseFloat(n)));
  return [r, g, b];
};

const colorDelta = (a, b) => {
  const x = parseRgb(a);
  if (!x) return null;
  return Math.max(...x.map((v, i) => Math.abs(v - b[i])));
};

const band = (actual, reference, { tolerance = 6 } = {}) => {
  if (actual === null || actual === undefined || !Number.isFinite(actual)) return 'n/a';
  const d = Math.abs(actual - reference);
  if (d <= tolerance) return 'MATCH';
  if (d <= tolerance * 2) return 'CLOSE';
  return 'OFF';
};

const colorBand = (actual, reference) => {
  const d = colorDelta(actual, reference);
  if (d === null) return 'n/a';
  if (d <= 8) return 'MATCH';
  if (d <= 24) return 'CLOSE';
  return 'OFF';
};

/* Everything below runs in the page. Defensive: a missing primitive is null. */
const collect = () => {
  const style = (el) => (el ? getComputedStyle(el) : null);
  const rect = (el) => (el ? el.getBoundingClientRect() : null);
  const n = (value) => (Number.isFinite(parseFloat(value)) ? Math.round(parseFloat(value) * 10) / 10 : null);

  const sidebar = document.querySelector('.plane-sidebar');
  const navLinks = [...document.querySelectorAll('.plane-nav-link')];
  const activeNav = document.querySelector('.plane-nav-link.active');
  const navLabel = document.querySelector('.plane-nav-link__label');
  /* Active state is a sliding pill positioned behind the link, so the link's
     own background reads as transparent and says nothing about the treatment. */
  const navPill = document.querySelector('.plane-nav-pill');
  const content =
    document.querySelector('main.plane-content') || document.querySelector('#app-main');
  const inner = document.querySelector('.plane-content-inner') || content;

  const visible = (el) => {
    const r = rect(el);
    return !!r && r.width > 0 && r.height > 0;
  };

  /* Topbar: PageHeader is the Linear header-row counterpart. */
  const topbar = document.querySelector('.page-header') || inner?.firstElementChild || null;
  const topbarTitle = document.querySelector('.page-header__title');

  /* Icon cluster at the top-right of the surface (Linear's filter/sort pair). */
  const headerButtons = [...document.querySelectorAll('button, [role="button"]')].filter((el) => {
    const r = rect(el);
    return r && r.top < 160 && r.left > window.innerWidth * 0.55 && visible(el);
  });

  /*
    Tabs, preferring real tab semantics. The old fallback matched
    `[class*="tab"] button`, which selected every button inside any element
    whose class merely CONTAINED "tab" — so the settings page reported "22 tabs"
    that were a member-name link and a row of header icon buttons. A surface
    with proper role="tab" markup is measured from that; otherwise the fallback
    requires a plural tablist/tabs container, which is what actual strips use.
  */
  const roleTabs = [...document.querySelectorAll('[role="tab"]')].filter(visible);
  const tabEls = roleTabs.length
    ? roleTabs
    : [...document.querySelectorAll('[class*="tablist"] > *, [class*="tabs"] > button, [class*="tabs"] > a')]
        .filter(visible);
  const tablist = document.querySelector('[role="tablist"], [class*="tabs"]');
  const firstTab = tabEls[0] || null;
  const firstTabStyle = style(firstTab);

  /* Rows: the most common row height among repeated list-ish children. */
  const rowHeights = [];
  const rowSamples = [];
  document.querySelectorAll('li, tr, [class*="row"], [class*="record"]').forEach((el) => {
    const r = rect(el);
    if (!r) return;
    if (r.height >= 24 && r.height <= 120 && r.width > 200) {
      rowHeights.push(Math.round(r.height));
      if (rowSamples.length < 40) {
        rowSamples.push([Math.round(r.height), `${el.tagName.toLowerCase()}.${(el.className || '').toString().trim().split(/\s+/).slice(0, 2).join('.')}`]);
      }
    }
  });
  const histogram = rowHeights.reduce((acc, h) => {
    acc[h] = (acc[h] || 0) + 1;
    return acc;
  }, {});
  const dominantRowHeight =
    Object.entries(histogram)
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  /* Which element the winning height belongs to — a height without an owner
     cannot be acted on. */
  const dominantRowSample = dominantRowHeight === null
    ? null
    : rowSamples.find(([h]) => String(h) === String(dominantRowHeight))?.[1] ?? null;

  const tables = [...document.querySelectorAll('table')].filter(visible);
  const firstBodyRow = tables[0]?.querySelector('tbody tr') || null;

  /* Linear puts a count next to the surface title ("1 team", "8 items"). */
  const bodyText = (content?.innerText || '').replace(/\s+/g, ' ').slice(0, 3000);
  const countMatch = bodyText.match(/\b(\d[\d,]*)\s+(items?|teams?|members?|projects?|exams?|problems?|rounds?|results?|files?)\b/i);

  /* Empty states, group headers, split panes. */
  const emptyStateEl =
    document.querySelector('[class*="empty"]') || document.querySelector('.plane-empty');
  const groupHeaderEl = document.querySelector(
    '[class*="group-header"], [class*="section__head"], .settings-nav-group-title'
  );
  /* The list pane specifically, not "the first element whose class contains
     'pane'" — that matched .prose-pane-layout, the full-width wrapper, and
     reported a split of 1.0 for every two-pane surface. */
  const listPane = document.querySelector('.prose-pane-list');
  const detailPane = document.querySelector('.prose-pane-detail');
  const splitFraction =
    listPane && detailPane && content
      ? Math.round((rect(listPane).width / rect(content).width) * 1000) / 1000
      : null;

  /* Accent: whatever the primary action paints with. */
  const primary =
    document.querySelector('[class*="primary"][class*="button"], [class*="Button"][class*="primary"], .plane-button--primary') ||
    [...document.querySelectorAll('button')].find((b) => /primary/i.test(b.className));

  const sidebarStyle = style(sidebar);
  const activeStyle = style(activeNav);
  const navLabelStyle = style(navLabel);
  const topbarStyle = style(topbar);

  return {
    viewport: { w: window.innerWidth, h: window.innerHeight },
    sidebar: sidebar
      ? {
          width: Math.round(rect(sidebar).width),
          bg: sidebarStyle.backgroundColor,
          borderRight: sidebarStyle.borderRightWidth,
        }
      : null,
    contentBg: style(content)?.backgroundColor || null,
    nav: {
      count: navLinks.length,
      rowHeight: navLinks.length ? n(rect(navLinks[0]).height) : null,
      sample: navLinks.slice(0, 3).map((el) => `${el.tagName.toLowerCase()}.${(el.className || '').toString().trim().split(/\s+/).slice(0, 2).join('.')}`),
      /* Tallest and shortest row, so one outlier cannot hide behind the first
         item (settings' first nav link is its Back button). */
      rowHeights: navLinks.length
        ? [
            Math.min(...navLinks.map((el) => n(rect(el).height))),
            Math.max(...navLinks.map((el) => n(rect(el).height))),
          ]
        : null,
      labelSize: navLabelStyle ? n(navLabelStyle.fontSize) : null,
      iconSize: navLinks.length
        ? n(style(navLinks[0].querySelector('svg'))?.width)
        : null,
      activeBg: activeStyle?.backgroundColor || null,
      activeRadius: activeStyle ? n(activeStyle.borderRadius) : null,
      activeColor: activeStyle?.color || null,
      activeWeight: activeStyle?.fontWeight || null,
      pill: navPill
        ? {
            bg: style(navPill).backgroundColor,
            radius: n(style(navPill).borderRadius),
            height: n(rect(navPill).height),
            insets: `${n(style(navPill).left)}/${n(style(navPill).right)}`,
            transition: style(navPill).transitionProperty,
          }
        : null,
      groupLabel: (() => {
        /* The section label element itself. Matching [class*="nav-group"] found
           the WRAPPING div, so this reported the concatenated labels of every
           group ("AccountAppearanceSecurit") at the wrong size. */
        const el = document.querySelector('.plane-nav-section, .plane-nav-group__label, .settings-nav-group-title');
        return el ? { text: el.textContent.trim().slice(0, 24), size: n(style(el).fontSize) } : null;
      })(),
    },
    topbar: topbar
      ? {
          height: n(rect(topbar).height),
          bg: topbarStyle.backgroundColor,
          title: topbarTitle ? topbarTitle.textContent.trim().slice(0, 32) : null,
          titleSize: topbarTitle ? n(style(topbarTitle).fontSize) : n(topbarStyle.fontSize),
          titleWeight: topbarTitle ? style(topbarTitle).fontWeight : null,
          rightButtons: headerButtons.length,
          rightButtonSize: headerButtons[0] ? n(rect(headerButtons[0]).height) : null,
        }
      : null,
    tabs: firstTab
      ? {
          count: tabEls.length,
          label: firstTab.textContent.trim().slice(0, 24),
          height: n(rect(firstTab).height),
          radius: n(firstTabStyle.borderRadius),
          activeBg: firstTabStyle.backgroundColor,
          containerBg: tablist ? style(tablist).backgroundColor : null,
          /* Which selector matched. Without this, "22 · 'Alice Chen'" is a
             number with no owner and cannot be acted on. */
          sample: tabEls.slice(0, 3).map((el) => `${el.tagName.toLowerCase()}.${(el.className || '').toString().trim().split(/\s+/).slice(0, 2).join('.')}`),
        }
      : null,
    rows: {
      dominantHeight: dominantRowHeight === null ? null : Number(dominantRowHeight),
      dominantSample: dominantRowSample,
      topSamples: rowSamples.slice(0, 6).map(([h, c]) => `${h}px ${c}`),
      tableCount: tables.length,
      firstRowHeight: firstBodyRow ? n(rect(firstBodyRow).height) : null,
      countLine: countMatch ? countMatch[0] : null,
    },
    emptyState: emptyStateEl
      ? {
          text: emptyStateEl.textContent.trim().slice(0, 80),
          height: n(rect(emptyStateEl)?.height),
        }
      : null,
    groupHeader: groupHeaderEl
      ? { text: groupHeaderEl.textContent.trim().slice(0, 40), height: n(rect(groupHeaderEl).height) }
      : null,
    splitFraction,
    accent: primary ? style(primary).backgroundColor : null,
  };
};

/* ── boot ─────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url);
let viteEntry = require.resolve('vite', { paths: [CLIENT_DIR] });
try {
  const pkg = require.resolve('vite/package.json', { paths: [CLIENT_DIR] });
  const esmEntry = path.join(path.dirname(pkg), 'dist/node/index.js');
  if (fs.existsSync(esmEntry)) viteEntry = esmEntry;
} catch {
  /* keep whatever the resolver returned */
}
const viteModule = await import(pathToFileURL(viteEntry).href);
const createServer = viteModule.createServer ?? viteModule.default?.createServer;
process.chdir(CLIENT_DIR);
const server = await createServer({
  root: CLIENT_DIR,
  server: { host: '127.0.0.1', port: PORT, strictPort: true },
  logLevel: 'warn',
});
await server.listen();
const BASE = `http://127.0.0.1:${server.config.server.port}`;

fs.mkdirSync(OUT_DIR, { recursive: true });

/*
  Only the two overlays that sit on top of the content: the demo welcome card
  and the cookie notice. A broader list (Close / Skip / Later) matched content
  controls — it once clicked an Archive row and left the run on a problem page,
  which then read as an app redirect bug.
*/
const dismissOverlays = async (page) => {
  for (const sel of [
    '[data-testid="demo-welcome-dismiss"]',
    '[aria-label="Dismiss cookie notice"]',
    'button:has-text("Dismiss cookie notice")',
  ]) {
    const btn = page.locator(sel).first();
    if (await btn.isVisible({ timeout: 400 }).catch(() => false)) {
      await btn.click({ timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(250);
    }
  }
};

/* ── run ──────────────────────────────────────────────────────────── */

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
const page = await context.newPage();

const errors = [];
page.on('pageerror', (e) => errors.push(String(e).split('\n')[0]));

await page.goto(`${BASE}/demo`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(2500);
await dismissOverlays(page);
await page.goto(`${BASE}/workspace/dashboard`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForTimeout(1200);
await dismissOverlays(page);
const landed = new URL(page.url()).pathname;

const results = [];
for (const surface of SURFACES) {
  errors.length = 0;
  await page.goto(`${BASE}${surface.path}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(1400);
  await dismissOverlays(page);
  const metrics = await page.evaluate(collect).catch((e) => ({ error: e.message }));
  const shot = path.join(OUT_DIR, `${surface.id}.png`);
  await page.screenshot({ path: shot, fullPage: false }).catch(() => {});
  results.push({
    ...surface,
    landed: new URL(page.url()).pathname,
    metrics,
    errors: [...errors],
    shot: path.relative(ROOT, shot),
  });
}

await browser.close();
await server.close();

/* ── report ───────────────────────────────────────────────────────── */

const shell = results[0]?.metrics || {};
const line = (label, actual, reference, extra = {}) =>
  `${label.padEnd(18)} ${String(reference).padEnd(9)} ${String(actual ?? '—').padEnd(11)} ${band(actual, reference, extra)}`;

console.log(`\nDemo session landed on: ${landed}\n`);
console.log('── Thresholds (Linear reference, ±4px read off the screenshots) ──');
console.log(line('sidebar width', shell.sidebar?.width, LINEAR.sidebarWidth));
console.log(line('nav row height', shell.nav?.rowHeight, LINEAR.navRowHeight));
console.log(line('nav label size', shell.nav?.labelSize, LINEAR.navLabelSize));
console.log(line('nav active radius', shell.nav?.activeRadius, LINEAR.navActiveRadius));
console.log(line('topbar height', shell.topbar?.height, LINEAR.topbarHeight));
console.log(
  `nav active pill     ${String(shell.nav?.pill?.bg ?? shell.nav?.activeBg).padEnd(9)} —              ${
    shell.nav?.pill ? 'sliding pill' : 'no pill element'
  }`
);
console.log(`accent              ${String(shell.accent).padEnd(9)} —              ${colorBand(shell.accent, LINEAR.accent)}`);
console.log(`sidebar bg          ${String(shell.sidebar?.bg).padEnd(9)} —              ${colorBand(shell.sidebar?.bg, LINEAR.sidebarBg)}`);
console.log(`content bg          ${String(shell.contentBg).padEnd(9)} —              ${colorBand(shell.contentBg, LINEAR.contentBg)}`);

console.log('\n── Per surface ──');
const header = [
  'surface'.padEnd(11),
  'nav'.padEnd(4),
  'side'.padEnd(5),
  'topbar'.padEnd(7),
  'tabs'.padEnd(5),
  'tab h'.padEnd(6),
  'rows'.padEnd(6),
  'count line'.padEnd(26),
  'split',
];
console.log(header.join(' '));
for (const r of results) {
  const m = r.metrics || {};
  console.log(
    [
      r.id.padEnd(11),
      String(m.nav?.count ?? '—').padEnd(4),
      String(m.sidebar?.width ?? '—').padEnd(5),
      String(m.topbar?.height ?? '—').padEnd(7),
      String(m.tabs?.count ?? '—').padEnd(5),
      String(m.tabs?.height ?? '—').padEnd(6),
      String(m.rows?.dominantHeight ?? m.rows?.firstRowHeight ?? '—').padEnd(6),
      String(m.rows?.countLine ?? '—').padEnd(26),
      String(m.splitFraction ?? '—'),
    ].join(' ')
  );
}

console.log('\n── Details ──');
for (const r of results) {
  const m = r.metrics || {};
  console.log(`\n${r.id}  (Linear: ${r.linear})`);
  console.log(`  landed        ${r.landed}`);
  console.log(`  sidebar       ${m.sidebar ? `${m.sidebar.width}px bg ${m.sidebar.bg}` : '—'}`);
  console.log(`  nav           ${m.nav ? `${m.nav.count} items · row ${m.nav.rowHeight}px · label ${m.nav.labelSize}px · icon ${m.nav.iconSize}px · active text ${m.nav.activeColor} w${m.nav.activeWeight} · group label ${m.nav.groupLabel ? `"${m.nav.groupLabel.text}" ${m.nav.groupLabel.size}px` : '—'}` : '—'}`);
  if (m.nav?.sample) console.log(`  nav selector  ${m.nav.sample.join(' | ')}`);
  if (m.nav?.rowHeights) console.log(`  nav row range ${m.nav.rowHeights[0]}–${m.nav.rowHeights[1]}px (all rows should agree)`);
  console.log(`  nav pill      ${m.nav?.pill ? `${m.nav.pill.bg} r${m.nav.pill.radius} h${m.nav.pill.height} insets ${m.nav.pill.insets} (${m.nav.pill.transition})` : 'none'}`);
  console.log(`  topbar        ${m.topbar ? `${m.topbar.height}px bg ${m.topbar.bg} · title "${m.topbar.title}" ${m.topbar.titleSize}px w${m.topbar.titleWeight} · right buttons ${m.topbar.rightButtons} @ ${m.topbar.rightButtonSize}px` : '—'}`);
  console.log(`  tabs          ${m.tabs ? `${m.tabs.count} · "${m.tabs.label}" ${m.tabs.height}px r${m.tabs.radius} bg ${m.tabs.activeBg} (track ${m.tabs.containerBg})` : 'none'}`);
  if (m.tabs?.sample) console.log(`  tab selector  ${m.tabs.sample.join(' | ')}`);
  console.log(`  rows          dominant ${m.rows?.dominantHeight ?? '—'} · tables ${m.rows?.tableCount ?? 0} · first row ${m.rows?.firstRowHeight ?? '—'} · count line ${m.rows?.countLine ? `"${m.rows.countLine}"` : 'none'}`);
  if (m.rows?.dominantSample) console.log(`  row selector  ${m.rows.dominantSample}`);
  if (m.rows?.topSamples) console.log(`  row heights   ${m.rows.topSamples.join(' | ')}`);
  console.log(`  group header  ${m.groupHeader ? `${m.groupHeader.height}px "${m.groupHeader.text}"` : 'none'}`);
  console.log(`  empty state   ${m.emptyState ? `${m.emptyState.height}px "${m.emptyState.text}"` : 'none'}`);
  console.log(`  split pane    ${m.splitFraction ?? 'none'}`);
  console.log(`  accent        ${m.accent ?? '—'}`);
  if (r.errors.length) console.log(`  errors        ${r.errors.join(' | ')}`);
  console.log(`  shot          ${r.shot}`);
}

const report = {
  generatedAt: new Date().toISOString(),
  viewport: VIEWPORT,
  reference: LINEAR,
  landed,
  surfaces: results,
};
fs.writeFileSync(path.join(OUT_DIR, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(`\nScreenshots: ${path.relative(ROOT, OUT_DIR)}/  (1600x1000)`);
console.log(`Report:      ${path.relative(ROOT, path.join(OUT_DIR, 'report.json'))}\n`);
