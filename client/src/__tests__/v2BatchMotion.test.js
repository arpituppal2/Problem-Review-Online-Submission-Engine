import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const css = [read('../styles/motion-steps.css'), read('../v2/styles/primitives.css'), read('../v2/styles/motion.css')].join('\n');
const markup = `<style>${css}</style>${Array.from({ length: 16 }, (_, i) => `<div data-index="${i}" class="${i < 12 ? 'in' : ''}" style="--i:${Math.floor(i / 4)}">row</div>`).join('')}`;
let browser;
beforeAll(async () => { browser = await chromium.launch(); });
afterAll(async () => { await browser?.close(); });

async function measure(reducedMotion) {
  const page = await browser.newPage({ reducedMotion });
  await page.setContent(markup);
  const styles = await page.locator('[data-index]').evaluateAll((nodes) => nodes.map((node) => {
    const style = getComputedStyle(node);
    return { delay: style.animationDelay, duration: style.animationDuration, name: style.animationName, opacity: style.opacity };
  }));
  await page.close();
  return styles;
}

describe('V2 list entrance motion', () => {
  it('keeps every row static, including the old .in class', async () => {
    const styles = await measure('no-preference');
    expect(styles).toHaveLength(16);
    expect(styles.every((s) => s.name === 'none')).toBe(true);
    expect(styles.every((s) => s.delay === '0s')).toBe(true);
    expect(styles.every((s) => s.opacity === '1')).toBe(true);
  });

  it('stays static when reduced motion is requested', async () => {
    const styles = await measure('reduce');
    expect(styles.every((s) => s.name === 'none' && s.delay === '0s')).toBe(true);
  });
});
