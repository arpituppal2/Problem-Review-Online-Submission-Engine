// @vitest-environment jsdom
// Inventory rows are a browsing surface: clicking the code or statement must
// open the preview sheet, never the full problem page. Double-click used to be
// a navigation shortcut; it is now another preview click.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 'u1', name: 'Author Alice' } }),
}));
vi.mock('../utils/DemoContext.jsx', () => ({
  useOptionalDemo: () => ({ isDemo: false }),
}));
vi.mock('../v2/shell/Header.jsx', () => ({
  default: ({ title }) => <header>{title}</header>,
}));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <span>{latex}</span>,
}));
vi.mock('../v2/components/ProblemPeek.jsx', () => ({
  default: ({ problem }) =>
    problem ? (
      <div role="dialog" aria-label="Problem preview">
        {problem.displayId}
      </div>
    ) : null,
}));

import Inventory from '../v2/pages/Inventory.jsx';

const PROBLEM = {
  id: 'p1',
  displayId: 'AL-0001',
  latex: 'Find the value of x.',
  stage: 'Published',
  rating: 1500,
  topics: ['Algebra'],
  author: { id: 'u1', firstName: 'Author', lastName: 'Alice' },
  createdAt: '2026-11-20T12:00:00.000Z',
};

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}</output>;
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  api.get.mockImplementation((url, config) => {
    if (url === '/problems') {
      return Promise.resolve({
        data: config?.params?.stage === 'Archived' ? [] : [PROBLEM],
      });
    }
    if (url === '/views') return Promise.resolve({ data: { views: [] } });
    return Promise.resolve({ data: [] });
  });
});

afterEach(cleanup);

const show = () =>
  render(
    <MemoryRouter initialEntries={['/inventory']}>
      <LocationProbe />
      <Inventory />
    </MemoryRouter>
  );

describe('inventory preview clicks', () => {
  it('opens the preview from the code link without changing route', async () => {
    show();
    fireEvent.click(await screen.findByRole('link', { name: 'AL-0001' }));

    expect((await screen.findByRole('dialog', { name: 'Problem preview' })).textContent).toBe(
      'AL-0001'
    );
    expect(screen.getByTestId('location').textContent).toBe('/inventory');
  });

  it('opens the preview from the statement link and ignores double-click navigation', async () => {
    show();
    fireEvent.click(await screen.findByRole('link', { name: 'Find the value of x.' }));
    expect(await screen.findByRole('dialog', { name: 'Problem preview' })).toBeTruthy();
    expect(screen.getByTestId('location').textContent).toBe('/inventory');

    const row = document.querySelector('.v2-invx-row:not(.v2-invx-row--skeleton)');
    fireEvent.doubleClick(row);
    expect(screen.getByTestId('location').textContent).toBe('/inventory');
  });
});
