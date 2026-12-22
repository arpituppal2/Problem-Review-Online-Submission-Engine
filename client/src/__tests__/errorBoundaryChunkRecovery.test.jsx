// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const api = vi.hoisted(() => ({ post: vi.fn(() => Promise.resolve()) }));
vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../lib/sentry.js', () => ({ reportError: vi.fn() }));

import ErrorBoundary, {
  isChunkLoadError,
  reloadForStaleChunk,
} from '../components/ErrorBoundary.jsx';

const CHUNK_MESSAGE =
  'Failed to fetch dynamically imported module: http://127.0.0.1:5173/assets/ExamDetail-abc123.js';

function Boom({ message }) {
  throw new Error(message);
}

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

describe('stale lazy-chunk recovery', () => {
  it('classifies dynamic-import failures without treating them as cold starts', () => {
    expect(isChunkLoadError(new Error(CHUNK_MESSAGE))).toBe(true);
    expect(isChunkLoadError(new Error('Loading chunk 12 failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
  });

  it('reloads once, then holds the cooldown instead of looping', () => {
    const reload = vi.fn();
    expect(reloadForStaleChunk(false, reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);

    expect(reloadForStaleChunk(false, reload)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);

    // A user-triggered retry may always ask for the current build.
    expect(reloadForStaleChunk(true, reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('recovers a lazy-route crash by requesting a fresh document', () => {
    render(
      <ErrorBoundary>
        <Boom message={CHUNK_MESSAGE} />
      </ErrorBoundary>
    );

    expect(window.sessionStorage.getItem('prose:chunk-reload-at')).toBeTruthy();
  });

  it('keeps an ordinary render crash on the 500 screen without reloading', () => {
    render(
      <ErrorBoundary>
        <Boom message="Cannot read properties of undefined (reading 'health')" />
      </ErrorBoundary>
    );

    expect(screen.getByRole('heading', { name: 'Internal server error' })).toBeTruthy();
    expect(window.sessionStorage.getItem('prose:chunk-reload-at')).toBeNull();
  });
});
