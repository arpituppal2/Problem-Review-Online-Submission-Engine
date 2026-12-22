// @vitest-environment jsdom
// The compile report has to reach the source itself: a fatal error draws a red
// dot in the gutter beside its line, a recoverable one an amber triangle.
//
// The findings arrive after mount — the compile happens while the editor is
// already open — so the refresh path is the one that matters.
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import LatexEditor from '../components/latex/LatexEditor.jsx';

afterEach(cleanup);

const SOURCE = 'a\nb\nc\nd\ne';
const findings = [
  { line: 2, message: 'Undefined control sequence', severity: 'error' },
  { line: 4, message: 'Reference undefined', severity: 'warning' },
];

const settle = () => new Promise((resolve) => setTimeout(resolve, 400));

describe('compile findings in the editor gutter', () => {
  it('draws the markers when a compile reports them after mount', async () => {
    const { rerender } = render(
      <LatexEditor value={SOURCE} label="Exam LaTeX" diagnostics={[]} />
    );
    await settle();
    expect(document.querySelector('.cm-lint-marker-error')).toBeNull();

    rerender(<LatexEditor value={SOURCE} label="Exam LaTeX" diagnostics={findings} />);
    await settle();

    expect(document.querySelector('.cm-gutter-lint')).not.toBeNull();
    expect(document.querySelector('.cm-lint-marker-error')).not.toBeNull();
    expect(document.querySelector('.cm-lint-marker-warning')).not.toBeNull();
  });
});
