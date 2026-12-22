// @vitest-environment jsdom
// The review loader used to be two title bars and three page-wide lines,
// which read as a second page heading over an empty page. The desk it
// becomes is a card with a meta row, four controls, a statement pane and a
// rail, so the placeholder has to be that shape.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 'u1', name: 'Reviewer', capabilities: { seeSolutions: 'Any' } } }),
}));
vi.mock('../utils/DemoContext.jsx', () => ({
  useDemo: () => ({ isDemo: false }),
  useOptionalDemo: () => ({ isDemo: false }),
}));

import Review from '../v2/pages/Review.jsx';

const memoryStorage = () => {
  const values = new Map();
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(String(key), String(value)),
    removeItem: (key) => values.delete(key),
    clear: () => values.clear(),
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  if (!window.localStorage) window.localStorage = memoryStorage();
  if (!window.sessionStorage) window.sessionStorage = memoryStorage();
  window.localStorage.clear();
  // The queue stays in flight, so the page keeps its placeholder up.
  api.get.mockImplementation(() => new Promise(() => {}));
});

afterEach(cleanup);

describe('review loading placeholder', () => {
  it('draws the desk it becomes instead of a second page heading', async () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/review']}>
        <Review />
      </MemoryRouter>,
    );

    const surface = await waitFor(
      () => {
        const found = container.querySelector('.v2-review-skeleton-surface');
        expect(found).toBeTruthy();
        return found;
      },
      { timeout: 3000 },
    );

    const region = container.querySelector('[role="status"]');
    expect(region).toBeTruthy();
    expect(region.textContent).toContain('Loading review problems');
    expect(region.contains(surface)).toBe(true);

    const head = surface.querySelector('.v2-review-skeleton-head');
    expect(head).toBeTruthy();
    expect(head.querySelectorAll('.v2-review-skeleton-chip').length).toBe(4);

    expect(surface.querySelector('.v2-review-skeleton-main')).toBeTruthy();
    expect(surface.querySelector('.v2-review-skeleton-rail')).toBeTruthy();

    // The bare page-wide heading bars from the old loader are gone.
    expect(container.querySelectorAll('.v2-review-skeleton-body').length).toBe(0);
  });
});
