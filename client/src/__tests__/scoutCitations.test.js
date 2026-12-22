// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { prepareCitations, prepareCodeBlocks } from '../v2/scout/ScoutCitations.jsx';
import { buildTaskModel } from '../v2/scout/scoutToolTrace.js';
import {
  isExternalSourceHref,
  isSelfReferentialProseGithubUrl,
  safeSourceHref,
  sourceDisplayTitle,
  sourceHostname,
} from '../lib/sourceLinks.js';

describe('Scout inline citations', () => {
  it('converts matching source Markdown links and numbered markers into citations', () => {
    const sources = [
      { label: 'nextjs.org', title: 'Next.js docs', path: 'https://nextjs.org/docs' },
      { label: 'example.com', title: 'Example docs', path: 'https://example.com/docs' },
    ];
    const html = '<p>See <a href="https://nextjs.org/docs/">nextjs.org</a> and [2].</p>';
    const prepared = prepareCitations(html, sources);
    expect(prepared.citations.map((citation) => citation.number)).toEqual([1, 2]);
    expect(prepared.html).not.toContain('<a ');
    expect(prepared.html).toContain('data-scout-citation="0"');
    expect(prepared.html).toContain('data-scout-citation="1"');
    expect(prepared.html).not.toContain('[2]');
  });

  it('leaves [n] inside inline code or unmatched links literal', () => {
    const sources = [
      { label: 'nextjs.org', title: 'Next.js docs', path: 'https://nextjs.org/docs' },
    ];
    const html = '<p>Use <code>x[1]</code> and <a href="https://example.com">example [1]</a>.</p>';
    const prepared = prepareCitations(html, sources);
    expect(prepared.citations).toHaveLength(0);
    expect(prepared.html).toBe(html);
  });

  it('keeps invalid source paths literal', () => {
    const sources = [{ label: 'Bad', title: 'Bad source', path: 'javascript:alert(1)' }];
    const prepared = prepareCitations('<p>Claim [1].</p>', sources);
    expect(prepared.citations).toHaveLength(0);
    expect(prepared.html).toBe('<p>Claim [1].</p>');
  });

  it('resolves [n] past five rows when workspace_overview returned more', () => {
    const sources = Array.from({ length: 8 }, (_, index) => ({
      label: `SC-00${index + 1}`,
      title: `Workspace problem ${index + 1}`,
      path: `/problem/00000000-0000-4000-8000-00000000000${index + 1}`,
    }));
    const prepared = prepareCitations('<p>The sixth problem [6] is in the inventory.</p>', sources);
    expect(prepared.citations).toHaveLength(1);
    expect(prepared.citations[0]).toMatchObject({
      number: 6,
      href: '/problem/00000000-0000-4000-8000-000000000006',
      source: { label: 'SC-006' },
    });
    expect(prepared.html).not.toContain('[6]');
    expect(prepared.html).toContain('data-scout-citation="0"');
  });

  it('routes fenced code blocks into code slots without touching code text', () => {
    const html = '<p>Run:</p><pre class="v2-disc-pre" data-lang="bash"><code class="v2-disc-code">echo &lt;x&gt; [1]</code></pre>';
    const prepared = prepareCodeBlocks(html);
    expect(prepared.codeBlocks).toEqual([{ lang: 'bash', code: 'echo <x> [1]' }]);
    expect(prepared.html).toContain('data-scout-code="0"');
    expect(prepared.html).not.toContain('<pre');
    const cited = prepareCitations(prepared.html, [{ label: 'nextjs.org', title: 'Docs', path: 'https://nextjs.org/docs' }]);
    expect(cited.citations).toHaveLength(0);
  });

  it('adds sentence punctuation before a fix-page citation link', () => {
    const sources = [
      { label: 'JL-0004', title: 'Needs Review · your problem · Elo 1780', path: '/problem/p-jl-4/fix' },
    ];
    const prepared = prepareCitations('<p>JL-0004 is your problem at 1780 Elo [1].</p>', sources);
    expect(prepared.citations[0].href).toBe('/problem/p-jl-4/fix');
    expect(prepared.html).toContain('1780 Elo. <span data-scout-citation="0"');
    const already = prepareCitations('<p>Needs review now. [1]</p>', sources);
    expect(already.html).toContain('now. <span data-scout-citation="0"');
    expect(already.html).not.toContain('..');
  });

  it('removes a bare or code problem code beside its own citation pill', () => {
    const sources = [
      { label: 'CP-0004', title: 'Duplicate problem', path: '/problem/p-cp-4' },
    ];
    const html = '<p><code>CP-0004</code> <a href="/problem/p-cp-4">CP-0004</a> and CP-0004 [1]</p>';
    const prepared = prepareCitations(html, sources);
    expect(prepared.citations).toHaveLength(2);
    expect(prepared.html).not.toContain('CP-0004');
    expect(prepared.html.match(/data-scout-citation=/g)).toHaveLength(2);
    expect(prepared.html).toContain('and <span data-scout-citation="1"');
  });

  it('removes a repeated problem code after a citation pill too', () => {
    const sources = [{ label: 'CP-0004', title: 'Duplicate problem', path: '/problem/p-cp-4' }];
    const prepared = prepareCitations('<p><a href="/problem/p-cp-4">CP-0004</a> CP-0004 is ready.</p>', sources);
    expect(prepared.citations).toHaveLength(1);
    expect(prepared.html).not.toContain('CP-0004');
    expect(prepared.html).toContain('</span> is ready.');
  });

  it('never attaches a problem pill to aggregate workspace counts', () => {
    const sources = [
      { label: 'CP-0005', title: 'Archived problem', path: '/problem/p-cp-5' },
      { label: 'BO-0003', title: 'Active problem', path: '/problem/p-bo-3' },
    ];
    const countHtml = '<p>Active Problems: 30 [2]<br />Archived Problems: 20 [1]</p>';
    const prepared = prepareCitations(countHtml, sources);
    expect(prepared.citations).toHaveLength(0);
    expect(prepared.html).not.toContain('CP-0005');
    expect(prepared.html).not.toContain('data-scout-citation');
    expect(prepared.html).not.toContain('[1]');
    expect(prepared.html).toContain('Active Problems: 30');
    expect(prepared.html).toContain('Archived Problems: 20');

    const mixed = prepareCitations(
      '<p>Archived Problems: 20 <a href="/problem/p-cp-5">CP-0005</a></p><p>CP-0005 was archived [1].</p>',
      sources
    );
    expect(mixed.citations).toHaveLength(1);
    expect(mixed.citations[0].source.label).toBe('CP-0005');
    expect(mixed.html.match(/data-scout-citation=/g)).toHaveLength(1);
    expect(mixed.html).toContain('CP-0005 was archived');

    const bold = prepareCitations('<p><strong>Active Problems:</strong> 30 [2]</p>', sources);
    expect(bold.citations).toHaveLength(0);
    expect(bold.html).not.toContain('data-scout-citation');
    expect(bold.html).toContain('Active Problems:');
  });

  it('shows every collision match in the trace instead of splitting matches into Used sources', () => {
    const codes = ['JK-0002', 'JL-0001', 'JK-0001', 'BO-0003', 'BO-0004'];
    const links = codes.map((code, index) => ({
      label: code,
      title: `${code} title`,
      path: `/problem/p-${index}`,
    }));
    const model = buildTaskModel(
      [{ kind: 'tool', toolCallId: 'c1', toolName: 'find_similar_problems', phase: 'end', resultCount: 5, links }],
      links.map((link, index) => ({ label: link.label, title: link.title, path: link.path }))
    );
    expect(model.items[0].links.map((link) => link.label)).toEqual(codes);
    expect(model.remainingSources).toEqual([]);
  });

  it('keeps fix-page links as links instead of turning them into citation pills', () => {
    const sources = [{ label: 'JL-0004', title: 'Needs Review', path: '/problem/p-1/fix' }];
    const prepared = prepareCitations('<p><a href="/problem/p-1/fix" class="v2-disc-link">Fix JL-0004</a></p>', sources);
    expect(prepared.citations).toHaveLength(0);
    expect(prepared.html).toContain('href="/problem/p-1/fix"');
    expect(prepared.html).toContain('Fix JL-0004');
  });

  it('never turns self-referential PROSE GitHub URLs into contest citations', () => {
    const archiveUrl = 'https://github.com/arpituppal2/problem-review-online-submission-engine/blob/main/README.md';
    const rawUrl = 'https://raw.githubusercontent.com/arpituppal2/problem-review-online-submission-engine/main/README.md';
    expect(isSelfReferentialProseGithubUrl(archiveUrl)).toBe(true);
    expect(isSelfReferentialProseGithubUrl(rawUrl)).toBe(true);
    expect(
      isSelfReferentialProseGithubUrl('https://github.com/arpituppal2/problem-review-online-submission-engine/blob/main/README.md')
    ).toBe(true);
    expect(isSelfReferentialProseGithubUrl('https://github.com/other/repo/blob/main/problem.pdf')).toBe(false);
    expect(safeSourceHref(archiveUrl)).toBe('');
    expect(sourceHostname(archiveUrl)).toBe('');
    expect(isExternalSourceHref(archiveUrl)).toBe(false);
    expect(sourceDisplayTitle({ title: 'LAMT Demo Archive 2026', label: 'github.com', href: archiveUrl })).not.toContain('github.com');
    expect(sourceDisplayTitle({ label: 'github.com', href: archiveUrl })).toBe('');
    expect(sourceDisplayTitle({ title: 'Other repo', label: 'github.com', href: 'https://github.com/other/repo' })).toContain('Other repo');
    expect(isSelfReferentialProseGithubUrl('https://github.com/other/prose/blob/main/doc.md')).toBe(false);

    const sources = [{ label: 'LAMT Demo Archive 2026', title: 'Demo problem', path: archiveUrl }];
    const prepared = prepareCitations(
      `<p>See <a href="${archiveUrl}">the archive row</a> [1].</p>`,
      sources
    );
    expect(prepared.citations).toHaveLength(0);
    expect(prepared.html).not.toContain('github.com');
    expect(prepared.html).toContain('the archive row');
  });
});
