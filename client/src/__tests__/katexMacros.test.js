import { describe, expect, it } from 'vitest';
import katex from 'katex';
import {
  DEFAULT_MACRO_DEFINITIONS,
  buildMacroPreamble,
  getKatexMacros,
  parseMacroDefinition,
  parseMacroRegistry,
  setWorkspaceMacros,
} from '../lib/katexMacros.js';
import { renderLatexToHtml } from '../lib/latexRender.js';

describe('workspace macro registry', () => {
  it('parses \\newcommand with and without arity', () => {
    expect(parseMacroDefinition('\\newcommand{\\RR}{\\mathbb{R}}')).toMatchObject({
      name: 'RR',
      key: '\\RR',
      body: '\\mathbb{R}',
      arity: 0,
    });
    expect(parseMacroDefinition('\\newcommand{\\floor}[1]{\\lfloor #1 \\rfloor}')).toMatchObject({
      name: 'floor',
      arity: 1,
    });
  });

  it('rejects I/O primitives, self-reference and malformed lines', () => {
    expect(parseMacroDefinition('\\newcommand{\\x}{\\input{/etc/passwd}}').error).toBeTruthy();
    expect(parseMacroDefinition('\\newcommand{\\loop}{\\loop}').error).toMatch(/refers to itself/);
    expect(parseMacroDefinition('\\def\\x{1}').error).toBeTruthy();
    expect(parseMacroDefinition('\\newcommand{\\bad name}{x}').error).toBeTruthy();
  });

  it('collects valid definitions and reports every invalid line', () => {
    const { definitions, errors } = parseMacroRegistry([
      '\\newcommand{\\A}{1}',
      '',
      '% a comment',
      '\\newcommand{\\B}{2}',
      '\\newcommand{\\C}{\\write18{rm -rf /}}',
    ]);
    expect(definitions).toEqual(['\\newcommand{\\A}{1}', '\\newcommand{\\B}{2}']);
    expect(errors).toHaveLength(1);
    expect(errors[0].line).toContain('\\C');
  });

  it('exposes the competition defaults through the KaTeX macro map', () => {
    const macros = getKatexMacros([]);
    for (const key of ['\\RR', '\\ZZ', '\\CC', '\\QQ', '\\floor', '\\ceil', '\\ord']) {
      expect(macros[key], key).toBeTruthy();
    }
    expect(macros['\\RR']).toBe('\\mathbb{R}');
    // Every default must actually expand under KaTeX, not merely exist.
    for (const definition of DEFAULT_MACRO_DEFINITIONS) {
      const name = definition.match(/^\\newcommand\{\\([A-Za-z]+)\}/)?.[1];
      const arity = /\\newcommand\{\\[A-Za-z]+\}\[(\d)\]/.exec(definition)?.[1];
      const source = arity === '1' ? `\\${name}{x}` : `\\${name}`;
      const html = katex.renderToString(source, { throwOnError: true, macros });
      expect(html, name).not.toContain('mtext');
    }
  });

  it('lets a workspace definition override a default without duplicating it', () => {
    const preamble = buildMacroPreamble(['\\newcommand{\\RR}{\\mathbf{R}}']);
    const occurrences = preamble.match(/\\newcommand\{\\RR\}/g) || [];
    expect(occurrences).toHaveLength(1);
    expect(preamble).toContain('\\mathbf{R}');
  });

  it('typesets a workspace macro in a real render pass', () => {
    setWorkspaceMacros(['\\newcommand{\\vect}[1]{\\mathbf{#1}}']);
    const html = renderLatexToHtml('Let $\\vect{v} \\in \\RR^2$.');
    expect(html).toContain('katex');
    // KaTeX renders unknown macros as a red \mtext error token; a resolved
    // macro produces real math markup instead.
    expect(html).not.toContain('mtext');
    expect(html).toContain('mathvariant="bold"');
    setWorkspaceMacros([]);
  });
});
