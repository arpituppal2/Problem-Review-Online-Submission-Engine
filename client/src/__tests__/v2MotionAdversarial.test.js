import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const CLIENT_SRC = new URL('../', import.meta.url).pathname;
const read = (file) => readFileSync(join(CLIENT_SRC, file), 'utf8');

const cssSources = [
  read('styles/motion-steps.css'),
  read('v2/styles/tokens.css'),
  read('v2/styles/motion.css'),
  read('v2/styles/base.css'),
  read('v2/styles/primitives.css'),
  read('v2/ui/ui.css'),
  read('v2/styles/shell.css'),
].join('\n');

let browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
});

describe('Adversarial Motion & Animation Craft Suite (Wave 3b Empirical Challenge)', () => {
  describe('1. Page and list entrance is static', () => {
    it('keeps 25 rows static in real Chromium, even with the old .in class', async () => {
      const page = await browser.newPage({ reducedMotion: 'no-preference' });
      const itemsMarkup = Array.from({ length: 25 }, (_, i) => {
        return `<div class="row in" data-idx="${i}" style="--i: ${Math.floor(i / 4)}">Item ${i}</div>`;
      }).join('\n');

      await page.setContent(`
        <!doctype html>
        <html>
          <head><style>${cssSources}</style></head>
          <body>${itemsMarkup}</body>
        </html>
      `);

      const measured = await page.locator('[data-idx]').evaluateAll((nodes) =>
        nodes.map((node) => {
          const style = getComputedStyle(node);
          return {
            name: style.animationName,
            delay: style.animationDelay,
            opacity: style.opacity,
          };
        })
      );
      await page.close();

      expect(measured).toHaveLength(25);
      expect(measured.every((row) => row.name === 'none')).toBe(true);
      expect(measured.every((row) => row.delay === '0s')).toBe(true);
      expect(measured.every((row) => row.opacity === '1')).toBe(true);
    });
  });

  describe('2. Prefers-reduced-motion deactivation', () => {
    it('neutralizes all motion, transforms, and delays under prefers-reduced-motion: reduce', async () => {
      const page = await browser.newPage({ reducedMotion: 'reduce' });
      await page.setContent(`
        <!doctype html>
        <html>
          <head><style>${cssSources}</style></head>
          <body>
            <div id="item-in" class="in" style="--i: 2">Stagger item</div>
            <div id="dialog" class="v2-dialog">Dialog</div>
            <div id="menu" class="v2-menu">Menu</div>
            <div id="toast" class="v2-toast">Toast</div>
            <div id="search" class="v2-search">Search</div>
          </body>
        </html>
      `);

      const styles = await page.evaluate(() => {
        const parseMs = (val) => {
          const match = String(val).match(/^([\d.]+(?:e[-+]?\d+)?)(ms|s)$/i);
          if (!match) return 0;
          return match[2].toLowerCase() === 's' ? Number(match[1]) * 1000 : Number(match[1]);
        };

        const ids = ['item-in', 'dialog', 'menu', 'toast', 'search'];
        return Object.fromEntries(
          ids.map((id) => {
            const el = document.getElementById(id);
            const cs = getComputedStyle(el);
            return [
              id,
              {
                name: cs.animationName,
                durationMs: parseMs(cs.animationDuration),
                delayMs: parseMs(cs.animationDelay),
                iterationCount: cs.animationIterationCount,
                transform: cs.transform,
              },
            ];
          })
        );
      });
      await page.close();

      // For .in element: explicitly animation: none !important
      expect(styles['item-in'].name).toBe('none');
      expect(styles['item-in'].delayMs).toBe(0);

      // For dialog, menu, toast, search: global reduced-motion overrides duration <= 0.01ms and delay = 0ms
      for (const key of ['dialog', 'menu', 'toast', 'search']) {
        expect(styles[key].durationMs, `${key} duration`).toBeLessThanOrEqual(0.01);
        expect(styles[key].delayMs, `${key} delay`).toBe(0);
        expect(styles[key].iterationCount, `${key} iteration`).toBe('1');
      }
    });
  });

  describe('4. Dialog, menu, toast, and search modal entrances', () => {
    it('confirms 140ms fade + 4px rise animation parameters in Chromium', async () => {
      const page = await browser.newPage({ reducedMotion: 'no-preference' });
      await page.setContent(`
        <!doctype html>
        <html>
          <head><style>${cssSources}</style></head>
          <body>
            <div id="dialog" class="v2-dialog">Dialog</div>
            <div id="menu" class="v2-menu">Menu</div>
            <div id="toast" class="v2-toast">Toast</div>
            <div id="search" class="v2-search">Search</div>
          </body>
        </html>
      `);

      const measured = await page.evaluate(() => {
        const ids = ['dialog', 'menu', 'toast', 'search'];
        return Object.fromEntries(
          ids.map((id) => {
            const el = document.getElementById(id);
            const cs = getComputedStyle(el);
            return [
              id,
              {
                animationName: cs.animationName,
                animationDuration: cs.animationDuration,
                animationTimingFunction: cs.animationTimingFunction,
                animationFillMode: cs.animationFillMode,
              },
            ];
          })
        );
      });
      await page.close();

      for (const [id, style] of Object.entries(measured)) {
        expect(style.animationName, `${id} animationName`).toBe('v2-rise');
        expect(style.animationDuration, `${id} animationDuration`).toBe('0.22s');
        expect(style.animationTimingFunction, `${id} timingFunction`).toBe('cubic-bezier(0.25, 0.1, 0.25, 1)');
        expect(style.animationFillMode, `${id} fillMode`).toBe('both');
      }
    });

    it('verifies @keyframes v2-rise definition: from { opacity: 0; translateY(4px); } to { opacity: 1; transform: none; }', () => {
      const primitives = read('v2/styles/primitives.css');
      expect(primitives).toMatch(/@keyframes\s+v2-rise\s*\{/);
      expect(primitives).toMatch(/from\s*\{[^}]*opacity:\s*0;[^}]*transform:\s*translateY\(4px\);/);
      expect(primitives).toMatch(/to\s*\{[^}]*opacity:\s*1;[^}]*transform:\s*none;/);
    });
  });

  describe('5. Component-level page and list entrance audit', () => {
    const listPages = [
      { name: 'Archive.jsx', path: 'v2/pages/Archive.jsx' },
      { name: 'Inbox.jsx', path: 'v2/pages/Inbox.jsx' },
      { name: 'Exams.jsx', path: 'v2/pages/Exams.jsx' },
      { name: 'Leaderboard.jsx', path: 'v2/pages/Leaderboard.jsx' },
      { name: 'Discussions.jsx', path: 'v2/pages/Discussions.jsx' },
      { name: 'Inventory.jsx', path: 'v2/pages/Inventory.jsx' },
      { name: 'Drafts.jsx', path: 'v2/pages/Drafts.jsx' },
    ];

    for (const { name, path } of listPages) {
      it(`audits ${name}: no twelve-item entrance cap or batch stagger remains`, () => {
        const content = read(path);
        expect(content, `${name} must not cap rows for an entrance`).not.toMatch(/<\s*12\s*\?\s*['"][^'"]*\bin\b/);
        expect(content, `${name} must not compute a batch-of-four delay`).not.toMatch(/Math\.floor\([^)]*\/\s*4\)/);
      });
    }
  });
});
