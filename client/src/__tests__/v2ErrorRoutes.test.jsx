// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const sentry = vi.hoisted(() => ({ reportError: vi.fn() }));

vi.mock('../lib/sentry.js', () => ({ reportError: sentry.reportError }));
vi.mock('../utils/AuthContext.jsx', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('../utils/api.js', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

import ErrorPage from '../v2/pages/ErrorPage.jsx';

afterEach(() => cleanup());

beforeEach(() => {
  sentry.reportError.mockClear();
  document.body.innerHTML = '';
});

describe('route error reporting', () => {
  it('reports the 500 route through the shared Sentry path', async () => {
    render(
      <MemoryRouter initialEntries={['/500']}>
        <ErrorPage type={500} />
      </MemoryRouter>,
    );

    await waitFor(() =>
      expect(sentry.reportError).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Route reached the 500 error surface' }),
        { code: '500', route: '/500' },
      ),
    );
    expect(sentry.reportError).toHaveBeenCalledTimes(1);
  });

  it('does not report expected 404/403/429 routes', async () => {
    for (const type of [404, 403, 429]) {
      render(
        <MemoryRouter initialEntries={[`/${type}`]}>
          <ErrorPage type={type} />
        </MemoryRouter>,
      );
      await Promise.resolve();
    }

    expect(sentry.reportError).not.toHaveBeenCalled();
  });
});
