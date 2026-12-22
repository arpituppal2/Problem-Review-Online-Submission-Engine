import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../v2/pages/Inbox.css', import.meta.url), 'utf8');

describe('Inbox split rule', () => {
  it('carries the divider through the header at the list edge', () => {
    expect(css).toMatch(/\.v2-inbox-shell\s*\{[^}]*--inbox-split:/s);
    const rule =
      [...css.matchAll(/\.v2-inbox-divider\s*\{[^}]*\}/gs)]
        .map((match) => match[0])
        .find((block) => /position:\s*absolute/.test(block)) || '';
    expect(rule).toMatch(/top:\s*0;/);
    expect(rule).toMatch(/bottom:\s*0;/);
    expect(rule).toMatch(/left:\s*var\(--inbox-list-w\)/);
    expect(rule).toMatch(/background:\s*var\(--inbox-split\)/);
  });

  it('paints the split exactly once', () => {
    const rules = [...css.matchAll(/\.v2-inbox-resizer(?:::after)?\s*\{[^}]*\}/gs)].map(
      (match) => match[0]
    );
    expect(rules.some((rule) => /background:\s*var\(--inbox-split\)/.test(rule))).toBe(false);
    expect(
      rules.find((rule) => /cursor:\s*col-resize/.test(rule)) || ''
    ).not.toMatch(/margin-left:\s*-/);
  });

  it('stops the split line animating while the split is dragged', () => {
    expect(css).toMatch(
      /\.v2-inbox-shell:has\(\.v2-inbox\.is-resizing\) \.v2-inbox-divider\s*\{[^}]*transition:\s*none;/s
    );
  });

  it('keeps the header tools on the panel fold beat', () => {
    const header =
      [...css.matchAll(/\.v2-inbox-shell \.v2-hdr--inbox\s*\{[^}]*\}/gs)]
        .map((match) => match[0])
        .find((block) => /grid-template-columns:/.test(block)) || '';
    expect(header).toMatch(
      /transition:\s*grid-template-columns var\(--motion-duration-fold\) var\(--motion-ease-fold\)/
    );
  });

  it('moves the header rule and the split on the same fold beat', () => {
    const rule =
      [...css.matchAll(/\.v2-hdr--inbox::after\s*\{[^}]*\}/gs)].map((m) => m[0])[0] || '';
    expect(rule).toMatch(/transition:\s*width var\(--motion-duration-fold\) var\(--motion-ease-fold\)/);

    const divider =
      [...css.matchAll(/\.v2-inbox-divider\s*\{[^}]*\}/gs)]
        .map((m) => m[0])
        .find((block) => /position:\s*absolute/.test(block)) || '';
    expect(divider).toMatch(/transition:\s*left var\(--motion-duration-fold\) var\(--motion-ease-fold\)/);

    const grid = [...css.matchAll(/\.v2-inbox\s*\{[^}]*\}/gs)]
      .map((m) => m[0])
      .filter((block) => /transition:\s*grid-template-columns/.test(block));
    expect(grid.some((block) => /var\(--motion-duration-fold\)/.test(block))).toBe(true);
  });

  it('stops the header tools and rule easing while the split is dragged', () => {
    const drag = [...css.matchAll(/:has\(\.v2-inbox\.is-resizing\)[^{]*\{[^}]*\}/gs)].map(
      (m) => m[0]
    );
    expect(drag.some((block) => /v2-hdr--inbox/.test(block) && /transition:\s*none/.test(block))).toBe(
      true
    );
  });

  it('draws a visible hairline between consecutive notification rows', () => {
    const rule =
      [...css.matchAll(/\.v2-inbox-row-item \+ \.v2-inbox-row-item[^{]*\{[^}]*\}/gs)].map(
        (match) => match[0]
      )[0] || '';
    expect(rule).toMatch(/height:\s*var\(--hairline\)/);
    expect(rule).toMatch(/background:\s*var\(--line\)/);
  });

  it('lets the detail copy fill the single-pane reading width', () => {
    const singlePane = css.slice(css.indexOf('@media (max-width: 900px)'));
    const rule =
      singlePane.match(
        /\.v2-inbox-detail h2,\s*\.v2-inbox-stem,\s*\.v2-inbox-quote\s*\{[^}]*max-width:\s*none;/s
      )?.[0] || '';
    expect(rule).not.toBe('');
  });
});
