// @vitest-environment jsdom
// Vitest compiles this test with the classic JSX runtime.
// eslint-disable-next-line no-unused-vars, unused-imports/no-unused-imports
import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import KatexRenderer from '../components/KatexRenderer.jsx';

afterEach(cleanup);

describe('KatexRenderer math fields', () => {
  it('renders a bare LaTeX answer as KaTeX instead of source text', () => {
    const { container } = render(
      <KatexRenderer latex={String.raw`6\sqrt3-3\pi`} math />
    );

    expect(container.querySelector('.katex')).toBeTruthy();
    const visible = container.querySelector('.katex-html');
    expect(visible).toBeTruthy();
    expect(visible.textContent).not.toContain('\\sqrt');
    expect(visible.textContent).not.toContain('\\pi');
  });

  it('leaves already-delimited math untouched', () => {
    const { container } = render(
      <KatexRenderer latex={String.raw`$6\sqrt3-3\pi$`} math />
    );

    expect(container.querySelector('.katex')).toBeTruthy();
    const visible = container.querySelector('.katex-html');
    expect(visible).toBeTruthy();
    expect(visible.textContent).not.toContain('$');
    expect(visible.textContent).not.toContain('\\sqrt');
  });

  it('keeps a plain-language answer readable as text', () => {
    const { container } = render(<KatexRenderer latex="No solution" math />);

    expect(container.querySelector('.katex')).toBeNull();
    expect(container.textContent).toContain('No solution');
  });
});
