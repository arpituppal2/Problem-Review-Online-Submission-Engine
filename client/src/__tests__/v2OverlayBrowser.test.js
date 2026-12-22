// Real-browser overlay proof (G6). The jsdom suite in v2UiPrimitives proves
// the React handlers; this bundles the actual Dialog component and its CSS,
// runs it in Chromium, and drives real keyboard and pointer events. It also
// covers focus escaping the panel, which a jsdom-only test cannot model.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const SRC = new URL('../', import.meta.url).pathname;
const read = (relative) => readFileSync(`${SRC}${relative}`, 'utf8');
const CSS = [
  read('v2/styles/tokens.css'),
  read('v2/styles/base.css'),
  read('v2/ui/ui.css'),
].join('\n');

let browser;
let bundle;

beforeAll(async () => {
  const result = await build({
    entryPoints: [new URL('./fixtures/dialogHarness.jsx', import.meta.url).pathname],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    // The harness injects the real stylesheets itself; imported component CSS
    // has no output path in a write:false bundle.
    loader: { '.css': 'empty' },
    define: {
      'process.env.NODE_ENV': '"production"',
      'import.meta.env.VITE_API_URL': '""',
    },
    logLevel: 'silent',
  });
  bundle = result.outputFiles[0].text;
  browser = await chromium.launch();
}, 30000);

afterAll(async () => {
  await browser?.close();
});

async function newPage() {
  const page = await browser.newPage();
  page.on('pageerror', (error) => console.error('PAGEERROR', error.message));
  // The shared api module performs a session bootstrap at import time. Keep
  // it in-page and deterministic instead of reaching a real environment.
  await page.route('**/api/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  );
  // setContent leaves the page on an opaque origin, where reading localStorage
  // throws and the app's session bootstrap never reaches the first render.
  // Serve the harness from a routed http origin so browser storage works.
  const html = `<!doctype html><html><head><style>${CSS}</style></head><body style="overflow:auto"><div id="root"></div></body></html>`;
  await page.route('http://prose.test/', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: html })
  );
  await page.goto('http://prose.test/');
  await page.addScriptTag({ content: bundle });
  await page.waitForSelector('#opener');
  return page;
}

async function openDialog(page, selector = '#opener') {
  await page.click(selector);
  await page.waitForSelector('[role="dialog"]');
  await page.waitForFunction(() => document.activeElement?.id === 'first');
}

const activeId = (page) => page.evaluate(() => document.activeElement?.id || '');

describe('V2 Dialog in Chromium', () => {
  it('focuses the first control, locks scroll, and restores both on Escape', async () => {
    const page = await newPage();
    await openDialog(page);

    expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');
    expect(await activeId(page)).toBe('first');
    expect(await page.locator('[role="dialog"]').getAttribute('aria-modal')).toBe('true');
    expect(await page.locator('[role="dialog"]').getAttribute('aria-labelledby')).toBeTruthy();

    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="dialog"]', { state: 'detached' });
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('auto');
    expect(await activeId(page)).toBe('opener');
    await page.close();
  });

  it('traps Tab and Shift+Tab inside the panel', async () => {
    const page = await newPage();
    await openDialog(page);

    await page.focus('#last');
    await page.keyboard.press('Tab');
    expect(await activeId(page)).toBe('first');

    await page.focus('#first');
    await page.keyboard.press('Shift+Tab');
    expect(await activeId(page)).toBe('last');

    await page.close();
  });

  it('closes on Escape and recovers focus even if focus escapes the panel', async () => {
    const page = await newPage();
    await openDialog(page);

    await page.focus('#outside');
    expect(await activeId(page)).toBe('outside');
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="dialog"]', { state: 'detached' });
    expect(await activeId(page)).toBe('opener');

    await page.close();
  });

  it('pulls focus back into the panel when Tab is pressed outside it', async () => {
    const page = await newPage();
    await openDialog(page);

    await page.focus('#outside');
    await page.keyboard.press('Tab');
    expect(await activeId(page)).toBe('first');

    await page.close();
  });

  it('closes only when the pointer starts on the scrim, not inside the panel', async () => {
    const page = await newPage();
    await openDialog(page);
    expect(await page.evaluate(() => document.elementFromPoint(5, 5)?.className || '')).toContain('v2-scrim');

    await page.mouse.click(5, 5);
    await page.waitForSelector('[role="dialog"]', { state: 'detached' });

    await openDialog(page);
    const box = await page.locator('[role="dialog"]').boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    expect(await page.locator('[role="dialog"]').count()).toBe(1);

    await page.close();
  });

  it('locks scroll, traps Tab and restores focus in the keyboard shortcuts sheet', async () => {
    const page = await newPage();
    await page.click('#open-shortcuts');
    await page.waitForSelector('[role="dialog"][aria-label="Keyboard shortcuts"]');
    await page.waitForFunction(() => document.activeElement?.textContent === 'Close');
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');

    await page.focus('#outside');
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('Close');

    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="dialog"][aria-label="Keyboard shortcuts"]', { state: 'detached' });
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('auto');
    expect(await activeId(page)).toBe('open-shortcuts');
    await page.close();
  });

  it('locks scroll, moves Tab into search controls and restores focus when search closes', async () => {
    const page = await newPage();
    await page.click('#open-search');
    await page.waitForSelector('[role="dialog"][aria-label="Search"]');
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Search');
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');

    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Close search');

    await page.focus('#outside');
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="dialog"][aria-label="Search"]', { state: 'detached' });
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('auto');
    expect(await activeId(page)).toBe('open-search');
    await page.close();
  });

  it('focuses a control-less panel and keeps Tab inside it', async () => {
    const page = await newPage();
    await page.click('#open-empty');
    await page.waitForSelector('[role="dialog"]');
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'dialog');

    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.getAttribute('role'))).toBe('dialog');

    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="dialog"]', { state: 'detached' });
    await page.close();
  });
});
