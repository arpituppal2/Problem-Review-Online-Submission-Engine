// Settings uses the same wide card frame as the main desks. The embedded
// profile keeps a 220px search floor, and the filters wrap instead of
// squeezing it. Settings → Profile starts at the profile card itself: the old
// name / role / email band above it is gone.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const profile = readFileSync(new URL('../v2/pages/Profile.css', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../v2/pages/Settings.css', import.meta.url), 'utf8');
const settingsSource = readFileSync(new URL('../v2/pages/Settings.jsx', import.meta.url), 'utf8');

const ruleFor = (source, selector) =>
  [...source.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .map((match) => ({ selectors: match[1].trim(), body: match[2] }))
    .find((rule) => rule.selectors.includes(selector));

describe('Account profile layout', () => {
  it('gives every settings section one wide main-page column', () => {
    const body = ruleFor(settings, '.v2-settings-body');
    expect(body.body).toMatch(/width:\s*min\(1040px, calc\(100% - 64px\)\)/);
    expect(settingsSource).not.toContain('wideSettings');
    expect(settingsSource).toContain('v2-set-board');
  });

  it('removes the page-tour question mark from Settings', () => {
    expect(settingsSource).toMatch(/<Header[\s\S]*?showDemoButton=\{false\}/);
  });

  it('renders Get Help as a real support card', () => {
    expect(settingsSource).toContain('v2-set-help');
    expect(settingsSource).not.toContain('<h2>Help &amp; support</h2>');
    expect(settingsSource).toContain('aria-label="Open the help guide"');
    expect(settingsSource).toContain('aria-label="Contact support"');
  });

  it('keeps a usable search field beside the filters', () => {
    const search = ruleFor(profile, '.v2-prof-search');
    expect(search).toBeTruthy();
    expect(search.body).toMatch(/min-width:\s*220px/);

    const controls = ruleFor(profile, '.v2-prof-controls');
    expect(controls.body).toMatch(/flex-wrap:\s*wrap/);

    const selects = ruleFor(profile, '.v2-prof-controls select');
    expect(selects.body).toMatch(/flex:\s*0 0 auto/);
  });

  it('starts Settings → Profile at the first profile card', () => {
    expect(ruleFor(settings, '.v2-set-profile .who')).toBeUndefined();
    expect(settingsSource).not.toContain('Director ·');
    expect(settingsSource).not.toContain('className="who"');
    expect(settingsSource).not.toContain('>Email</div>');
  });
});
