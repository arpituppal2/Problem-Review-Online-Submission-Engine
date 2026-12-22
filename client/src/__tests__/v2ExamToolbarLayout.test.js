import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../v2/pages/Exams.css', import.meta.url), 'utf8');

const blocks = (header) => {
  const found = [];
  let from = 0;
  while (from < css.length) {
    const start = css.indexOf(header, from);
    if (start < 0) break;
    const open = css.indexOf('{', start);
    let depth = 0;
    for (let i = open; i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      if (css[i] === '}') {
        depth -= 1;
        if (depth === 0) {
          found.push(css.slice(open + 1, i));
          from = i + 1;
          break;
        }
      }
    }
  }
  return found.join('\n');
};

describe('Exams toolbar layout', () => {
  it('keeps the search controls on the tabs row until the panel is narrow', () => {
    expect(css).not.toMatch(/@container\s*\(max-width:\s*900px\)/);
    const narrow = blocks('@container (max-width: 540px)');
    expect(narrow).toMatch(/\.v2-exam-scopebar\s*\{[^}]*flex-wrap:\s*wrap;/s);
    expect(narrow).toMatch(/\.v2-exam-scopebar__right\s*\{[^}]*width:\s*100%;/s);
    expect(narrow).toMatch(/\.v2-exam-scopebar__right\s*\{[^}]*margin-left:\s*0;/s);
    expect(narrow).toMatch(/\.v2-exam-search\s*\{[^}]*flex:\s*1 1 180px;/s);
    expect(css).toMatch(/\.v2-exam-tabs\s*\{[^}]*flex:\s*(?:none|0 0 auto);/s);
  });

  it('keeps the phone toolbar stacked on its own row', () => {
    const phone = blocks('@media (max-width: 600px)');
    expect(phone).toMatch(/\.v2-exam-scopebar\s*\{[^}]*flex-wrap:\s*wrap;/s);
    expect(phone).toMatch(/\.v2-exam-scopebar__right\s*\{[^}]*width:\s*100%;/s);
    expect(phone).toMatch(/\.v2-exam-scopebar__right\s*\{[^}]*margin-left:\s*0;/s);
  });
});
