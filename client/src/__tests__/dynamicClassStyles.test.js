// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.resolve(here, relative), 'utf8');

const contracts = [
  {
    emitter: '../components/Toast.jsx',
    construct: 'toast--${toast.type}',
    stylesheet: '../styles/toast.css',
    classes: ['toast--success', 'toast--error', 'toast--info'],
  },
  {
    emitter: '../v2/ui/Button.jsx',
    construct: 'v2-btn--${',
    stylesheet: '../v2/ui/ui.css',
    classes: ['v2-btn--sm', 'v2-btn--danger'],
  },
  {
    emitter: '../v2/pages/Fix.jsx',
    construct: 'v2-fix-tag--${tag.tone}',
    stylesheet: '../v2/pages/Fix.css',
    classes: ['v2-fix-tag--open', 'v2-fix-tag--resolved', 'v2-fix-tag--endorsed'],
  },
  {
    emitter: '../components/ErrorScreen.jsx',
    construct: 'v2-err--${code}',
    stylesheet: '../v2/pages/ErrorPage.css',
    classes: ['v2-err--500'],
  },
];

describe('dynamic class stylesheet coverage', () => {
  for (const contract of contracts) {
    it(`keeps every class emitted by ${contract.construct} in its stylesheet`, () => {
      expect(read(contract.emitter)).toContain(contract.construct);
      const css = read(contract.stylesheet);
      for (const className of contract.classes) {
        expect(css).toContain(`.${className}`);
      }
    });
  }
});
