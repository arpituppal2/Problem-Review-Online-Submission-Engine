import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const editor = readFileSync(new URL('../v2/styles/editor.css', import.meta.url), 'utf8');
const review = readFileSync(new URL('../v2/pages/Review.css', import.meta.url), 'utf8');
const shell = readFileSync(new URL('../v2/styles/shell.css', import.meta.url), 'utf8');
const inventory = readFileSync(new URL('../v2/pages/Inventory.css', import.meta.url), 'utf8');

describe('Touch layout', () => {
  it('stacks Write before the split can squeeze the editor', () => {
    expect(editor).toContain(
      '@media (max-width: 900px), (pointer: coarse) and (max-width: 1100px)'
    );
    expect(editor).toMatch(
      /@media \(max-width: 900px\), \(pointer: coarse\) and \(max-width: 1100px\) \{[\s\S]*?\.v2-write__sheet \{\s*grid-template-columns: minmax\(0, 1fr\);/
    );
  });

  it('gives touch-only actions and review tools 44px height', () => {
    expect(editor).toMatch(
      /@media \(pointer: coarse\) \{[\s\S]*?\.v2-app \.v2-write__actions \.btn \{[\s\S]*?height: 44px;[\s\S]*?min-height: 44px;/
    );
    expect(editor).toMatch(
      /@media \(pointer: coarse\) \{[\s\S]*?\.v2-app \.v2-statebar__leading \.ghost \{[\s\S]*?height: 44px;[\s\S]*?min-height: 44px;/
    );
    expect(review).toMatch(
      /@media \(pointer: coarse\) \{[\s\S]*?\.v2-app \.v2-review-actions \.btn \{[\s\S]*?width: 44px;[\s\S]*?height: 44px;[\s\S]*?min-width: 44px;[\s\S]*?min-height: 44px;/
    );
    expect(review).toMatch(
      /\.v2-app \.v2-review-submitrow \.btn \{\s*min-height: 44px;/
    );
  });

  it('centres inventory statement links inside tablet touch targets', () => {
    expect(inventory).toMatch(
      /\.v2-invx-stmt\s*\{[^}]*display:\s*flex;[^}]*align-items:\s*center;/s
    );
    expect(inventory).toMatch(
      /\.v2-invx-stmt \.katex-render-root\s*\{[^}]*display:\s*block;[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;[^}]*white-space:\s*nowrap;/s
    );
    expect(inventory).toMatch(
      /@media \(max-width: 600px\) \{[\s\S]*?\.v2-invx-row \.v2-invx-stmt \.katex-render-root\s*\{[^}]*display:\s*inline;[^}]*overflow:\s*visible;[^}]*white-space:\s*normal;/s
    );
  });

  it('lifts sidebar section headings and header search on touch tablets', () => {
    expect(shell).toMatch(
      /@media \(pointer: coarse\) and \(min-width: 601px\) \{[\s\S]*?\.v2-app aside\.v2-side \.v2-grp \{\s*min-height: 44px;/
    );
    expect(shell).toMatch(
      /@media \(pointer: coarse\) \{[\s\S]*?\.v2-app \.v2-brand__search \{[\s\S]*?width: 44px;[\s\S]*?height: 44px;[\s\S]*?min-width: 44px;[\s\S]*?min-height: 44px;/
    );
  });
});
