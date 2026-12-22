import { describe, it, expect } from 'vitest';
import { formatDiscussionMarkdown } from '../lib/discussionMarkdown.js';

describe('formatDiscussionMarkdown', () => {
  it('renders headings, lists, bold, blockquotes, and KaTeX math together', () => {
    const input = [
      '# Round 1 Planning',
      'Here is what we need:',
      '- Easy problem: $x + y = 1$',
      '- Hard geometry: $\\triangle ABC$',
      '',
      '$$\\sum_{k=1}^n k = \\frac{n(n+1)}{2}$$',
      '',
      '> Quote from coordinator',
      'Check `testsolve` and ```python\nprint(1)\n```',
    ].join('\n');

    const html = formatDiscussionMarkdown(input);
    expect(html).toContain('<h2 class="v2-disc-h2">Round 1 Planning</h2>');
    expect(html).toContain('<ul class="v2-disc-list-ul">');
    expect(html).toContain('<li>Easy problem:');
    expect(html).toContain('katex');
    expect(html).toContain('katex-display');
    expect(html).toContain('<blockquote class="v2-disc-quote">Quote from coordinator</blockquote>');
    expect(html).toContain('<code class="v2-disc-inline-code">testsolve</code>');
    expect(html).toContain('<pre class="v2-disc-pre"><code class="v2-disc-code">print(1)</code></pre>');
  });

  it('safely escapes raw HTML while preserving markdown and math', () => {
    const input = '<script>alert(1)</script> Let $a < b$ and **bold** text';
    const html = formatDiscussionMarkdown(input);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('katex');
  });

  it('renders mentions and leaves legacy channel tokens as plain text', () => {
    const input = 'Hey @arpit check out @[Algebra Set 1] in #pw-general';
    const html = formatDiscussionMarkdown(input);
    expect(html).toContain('<span class="v2-disc-mention">@arpit</span>');
    expect(html).toContain('<span class="v2-disc-mention">@Algebra Set 1</span>');
    expect(html).toContain('#pw-general');
    expect(html).not.toContain('v2-disc-channel-link');
    expect(html).not.toContain('href="#channel-pw-general"');
  });

  it('keeps internal problem links in the same tab so the preview popup can open', () => {
    const html = formatDiscussionMarkdown('See [DR-0001](/problem/DR-0001) and [site](https://example.com/docs).');
    expect(html).toContain('<a href="/problem/DR-0001" class="v2-disc-link">DR-0001</a>');
    expect(html).toContain('<a href="https://example.com/docs" target="_blank" rel="noopener noreferrer" class="v2-disc-link">site</a>');
    expect(formatDiscussionMarkdown('[review](/problem/p-1?x=1#top)')).not.toContain('target="_blank"');
    expect(formatDiscussionMarkdown('[problem](/problems/DR-0002)')).not.toContain('target="_blank"');
    expect(formatDiscussionMarkdown('[link](/problem/DR-0001/fix)')).not.toContain('target="_blank"');
  });

  it('keeps table columns intact when inline math contains pipe characters', () => {
    const input = [
      '| Case | Expression | Note |',
      '| --- | --- | --- |',
      '| power | $2^n$ | grows fast |',
      '| abs | $|x|$ | nonnegative |',
      '| mixed | $2|x|$ and $a|b$ | both |',
      '| literal | A \\| B | escaped pipe |',
    ].join('\n');
    const html = formatDiscussionMarkdown(input);

    expect(html).toContain('<table class="v2-disc-table">');
    expect((html.match(/<th>/g) || []).length).toBe(3);
    expect((html.match(/<td>/g) || []).length).toBe(12);
    expect(html).toContain('katex');
    expect(html).not.toContain('$');
    expect(html).toContain('A | B');

    const currency = formatDiscussionMarkdown([
      '| Range | Value |',
      '| --- | --- |',
      '| $20-$x$ | $y$ |',
    ].join('\n'));
    expect((currency.match(/<th>/g) || []).length).toBe(2);
    expect((currency.match(/<td>/g) || []).length).toBe(2);
  });

  it('treats currency as literal before inline math and never pairs across lines', () => {
    const currency = formatDiscussionMarkdown('The prize is $20,000$ and the exponent is $n$.');
    expect(currency).toContain('$20,000');
    expect(currency).not.toContain('$20,000$');
    expect(currency).toContain('katex');

    const sentence = formatDiscussionMarkdown('It costs $15, and the exponent is $n$.');
    expect(sentence).toContain('$15');
    expect(sentence).not.toContain('andtheexponentisn');
    expect(sentence).not.toContain('$15$');
    expect(sentence).toContain('katex');

    const twoAmounts = formatDiscussionMarkdown(
      'The value is $20,000$, the second value is $15, and the exponent is $n$.'
    );
    expect(twoAmounts).toContain('$20,000');
    expect(twoAmounts).not.toContain('$20,000$');
    expect(twoAmounts).toContain('$15');
    expect(twoAmounts).toContain('katex');
    expect(twoAmounts).not.toContain('andtheexponentisn');

    const mix = formatDiscussionMarkdown(
      'Since $7$ is an odd prime and $7 \\mid 3+4$, we have $v_7(3^n + 4^n)$.'
    );
    expect(mix).toContain('katex');
    expect(mix).not.toContain('$');

    const missingClose = formatDiscussionMarkdown(
      'Since $7$ is an odd prime and $7 \\mid 3+4, we have $v_7(3^n + 4^n)$.'
    );
    expect(missingClose).toContain('katex');
    expect(missingClose).not.toContain('$');
    expect(missingClose).not.toContain('andtheexponentisn');

    const years = formatDiscussionMarkdown('In $2023$, find the least $n$ with $100$ divisors.');
    expect(years).toContain('katex');
    expect(years).not.toContain('$2023');

    const unclosed = formatDiscussionMarkdown('An unclosed $x\n\nnext line has $y$ math.');
    expect(unclosed).toContain('$x');
    expect(unclosed).toContain('katex');
    expect(unclosed).not.toContain('$x next line has y$');
  });

  it('handles empty and null inputs safely', () => {
    expect(formatDiscussionMarkdown('')).toBe('');
    expect(formatDiscussionMarkdown(null)).toBe('');
    expect(formatDiscussionMarkdown(undefined)).toBe('');
  });
});
