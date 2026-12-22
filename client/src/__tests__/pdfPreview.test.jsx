// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PdfPreview from '../v2/components/PdfPreview.jsx';

const pageMock = {
  getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale }),
  render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
};

const documentMock = {
  numPages: 3,
  getPage: vi.fn(() => Promise.resolve(pageMock)),
  destroy: vi.fn(),
};

const getDocument = vi.fn(() => ({
  promise: Promise.resolve(documentMock),
  destroy: vi.fn(),
}));

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: (...args) => getDocument(...args),
}));

vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: 'pdf.worker.mjs' }));

describe('PdfPreview', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    getDocument.mockClear();
    documentMock.getPage.mockClear();
  });

  it('renders a custom toolbar with page, zoom, fit, theme and download controls', async () => {
    const onToggleDark = vi.fn();
    const onDownload = vi.fn();
    const onSwitchToEditor = vi.fn();
    render(
      <PdfPreview
        src="blob:preview"
        title="Readiness Review"
        onToggleDark={onToggleDark}
        downloadHref="blob:preview-download"
        onDownload={onDownload}
        onSwitchToEditor={onSwitchToEditor}
      />
    );

    expect(screen.queryByTitle('Readiness Review')).toBeNull();
    expect(screen.getByRole('toolbar', { name: 'PDF controls' })).not.toBeNull();
    const pageInput = screen.getByRole('textbox', { name: 'Page number' });
    await waitFor(() => expect(pageInput.disabled).toBe(false));
    expect(screen.getByText('/ 3')).not.toBeNull();
    await waitFor(() => {
      expect(screen.getAllByRole('img')).toHaveLength(3);
      expect(screen.getByRole('img', { name: 'Readiness Review, page 1' })).not.toBeNull();
      expect(screen.getByRole('img', { name: 'Readiness Review, page 3' })).not.toBeNull();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(pageInput.value).toBe('2');
    fireEvent.change(pageInput, { target: { value: '3' } });
    fireEvent.keyDown(pageInput, { key: 'Enter' });
    expect(pageInput.value).toBe('3');

    const zoomBefore = document.querySelector('.v2-pdf-toolbar__zoom').textContent;
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    await waitFor(() =>
      expect(document.querySelector('.v2-pdf-toolbar__zoom').textContent).not.toBe(zoomBefore)
    );
    fireEvent.click(screen.getByRole('button', { name: 'Fit height' }));
    expect(screen.getByRole('button', { name: 'Fit height' }).getAttribute('aria-pressed')).toBe(
      'true'
    );
    expect(screen.getByRole('button', { name: 'Fit width' }).getAttribute('aria-pressed')).toBe(
      'false'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Fit width' }));
    expect(screen.getByRole('button', { name: 'Fit width' }).getAttribute('aria-pressed')).toBe(
      'true'
    );
    expect(screen.getByRole('button', { name: 'Fit height' }).getAttribute('aria-pressed')).toBe(
      'false'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Switch PDF to dark mode' }));
    expect(onToggleDark).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    expect(onDownload).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to editor' }));
    expect(onSwitchToEditor).toHaveBeenCalledTimes(1);
  });

  it('zooms the PDF on a trackpad pinch instead of the browser page', async () => {
    render(<PdfPreview src="blob:preview" title="Readiness Review" />);
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Page number' }).disabled).toBe(false));
    const viewer = document.querySelector('.v2-pdf-viewer');
    const zoom = document.querySelector('.v2-pdf-toolbar__zoom');
    const before = zoom.textContent;

    const pinch = new WheelEvent('wheel', {
      deltaY: -10,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    viewer.dispatchEvent(pinch);

    expect(pinch.defaultPrevented).toBe(true);
    await waitFor(() => expect(zoom.textContent).not.toBe(before));
    expect(screen.getByRole('button', { name: 'Fit width' }).getAttribute('aria-pressed')).toBe(
      'false'
    );

    const scroll = new WheelEvent('wheel', {
      deltaY: -10,
      bubbles: true,
      cancelable: true,
    });
    viewer.dispatchEvent(scroll);
    expect(scroll.defaultPrevented).toBe(false);
  });

  it('uses the night treatment and labels the toggle for returning to light', async () => {
    render(<PdfPreview src="blob:preview" dark onToggleDark={() => {}} />);
    const viewer = document.querySelector('.v2-pdf-viewer');
    expect(viewer.classList.contains('is-night')).toBe(true);
    expect(screen.getByRole('button', { name: 'Switch PDF to light mode' })).not.toBeNull();
  });
});