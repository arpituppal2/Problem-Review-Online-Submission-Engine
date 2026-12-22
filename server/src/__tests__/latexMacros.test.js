import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MACRO_DEFINITIONS,
  buildMacroPreamble,
  injectMacroPreamble,
  macrosFromSettings,
  parseMacroDefinition,
  parseMacroRegistry,
} from '../lib/latexMacros.js';

describe('server macro registry', () => {
  it('accepts the same syntax as the client registry', () => {
    expect(parseMacroDefinition('\\newcommand{\\ord}{\\operatorname{ord}}')).toMatchObject({
      name: 'ord',
      key: '\\ord',
      body: '\\operatorname{ord}',
    });
    expect(parseMacroDefinition('\\newcommand{\\x}{\\input{a}}').error).toBeTruthy();
    expect(parseMacroDefinition('\\newcommand{\\x}{\\x}').error).toMatch(/refers to itself/);
  });

  it('reads the registry off Organization.settings', () => {
    expect(macrosFromSettings({ latexMacros: ['\\newcommand{\\A}{1}'] })).toEqual(['\\newcommand{\\A}{1}']);
    expect(macrosFromSettings({ latexMacros: '\\newcommand{\\A}{1}\n\\newcommand{\\B}{2}' })).toHaveLength(2);
    expect(macrosFromSettings({})).toEqual([]);
    expect(macrosFromSettings(null)).toEqual([]);
  });

  it('builds a preamble with defaults first and workspace overrides winning', () => {
    const preamble = buildMacroPreamble({ latexMacros: ['\\newcommand{\\RR}{\\mathbf{R}}'] });
    for (const definition of DEFAULT_MACRO_DEFINITIONS) {
      const name = definition.match(/^\\(?:new)?command\{\\([A-Za-z]+)\}/)?.[1];
      if (name === 'RR') continue;
      expect(preamble).toContain(`\\newcommand{\\${name}}`);
    }
    expect((preamble.match(/\\newcommand\{\\RR\}/g) || [])).toHaveLength(1);
    expect(preamble).toContain('\\mathbf{R}');
  });

  it('injects before the document body, never after it', () => {
    const source = '\\documentclass{article}\n\\begin{document}\nHello \\RR\n\\end{document}';
    const injected = injectMacroPreamble(source, ['\\newcommand{\\RR}{\\mathbf{R}}']);
    const preambleAt = injected.indexOf('\\newcommand{\\RR}');
    const bodyAt = injected.indexOf('\\begin{document}');
    expect(preambleAt).toBeGreaterThan(-1);
    expect(preambleAt).toBeLessThan(bodyAt);
    // Idempotent source: the body is untouched.
    expect(injected).toContain('Hello \\RR');
  });

  it('prepends the block when the source has no document environment', () => {
    const injected = injectMacroPreamble('\\section{Only a fragment}', ['\\newcommand{\\RR}{\\mathbf{R}}']);
    expect(injected.startsWith('\\newcommand{\\RR}')).toBe(true);
  });

  it('never lets a forbidden definition reach the preamble', () => {
    const preamble = buildMacroPreamble({
      latexMacros: [
        '\\newcommand{\\safe}{\\mathbb{Q}}',
        '\\newcommand{\\evil}{\\write18{curl http://x}}',
      ],
    });
    expect(preamble).toContain('\\safe');
    expect(preamble).not.toContain('evil');
    expect(preamble).not.toContain('write18');
    expect(parseMacroRegistry({}).errors).toEqual([]);
  });
});
