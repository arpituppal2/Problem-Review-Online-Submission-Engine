// The review desk's loading line used to be a bare paragraph at the top-left
// of the page. It is a state of the whole desk now, centred in the space the
// problem will occupy.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const css = read('../v2/pages/Review.css');
const jsx = read('../v2/pages/Review.jsx');

const rule = (selector) => {
  const needle = `${selector} {`;
  const at = css.lastIndexOf(needle);
  if (at === -1) return '';
  const open = at + needle.length - 1;
  const close = css.indexOf('}', open);
  return close === -1 ? '' : css.slice(open + 1, close);
};

describe('review loading state', () => {
  it('centres the loading line instead of leaving it at the top edge', () => {
    expect(jsx).toContain('className="v2-review-loading"');

    const loading = rule('.v2-review-loading');
    expect(loading).toContain('display: grid');
    expect(loading).toContain('place-items: center');
    expect(loading).toContain('min-height');
  });
});
