// @vitest-environment jsdom
//
// Changing the code font size in Settings keeps a fixed-height editor box,
// so CodeMirror does not see a resized scroll area. Mounted editors must be
// told to refresh their measured line heights or the line numbers stay on
// the old spacing.
import React, { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import LatexEditor from '../components/latex/LatexEditor.jsx';
import { applyCodeAppearance } from '../v2/codeTheme.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.documentElement.style.removeProperty('--code-font-size');
  document.documentElement.style.removeProperty('--code-font-weight');
});

describe('LatexEditor code appearance remeasure', () => {
  it('marks mounted editors for a line-height refresh, then stops listening after unmount', async () => {
    const ref = createRef();
    const { unmount } = render(
      <LatexEditor ref={ref} value={'a\nb'} readOnly label="Code appearance preview" />,
    );
    await waitFor(() => expect(ref.current?.getView?.()).toBeTruthy());
    const view = ref.current.getView();
    const requestMeasure = vi.spyOn(view, 'requestMeasure');

    applyCodeAppearance({ theme: 'interface', size: 9, weight: 400 });

    expect(requestMeasure).toHaveBeenCalledTimes(1);

    applyCodeAppearance({ theme: 'github-dark', size: 9, weight: 400 });
    expect(requestMeasure).toHaveBeenCalledTimes(1);

    unmount();
    applyCodeAppearance({ theme: 'interface', size: 16, weight: 600 });
    expect(requestMeasure).toHaveBeenCalledTimes(1);
  });
});
