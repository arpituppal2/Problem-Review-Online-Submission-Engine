// @vitest-environment jsdom
// The inventory used to paint a generic three-block list above its table
// card, so the column header sat under the placeholders and the card below
// it was empty. This pins the loading state to the table: one region,
// inside the list card, directly under the header, one block per column.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 'u1', name: 'Author Alice', organization: { name: 'Math Olympiad' } } }),
}));
vi.mock('../utils/DemoContext.jsx', () => ({
  useDemo: () => ({ isDemo: false }),
  useOptionalDemo: () => ({ isDemo: false }),
}));

import Inventory from '../v2/pages/Inventory.jsx';

beforeEach(() => {
  vi.clearAllMocks();
  // The page stays in its loading state for the length of the test.
  api.get.mockImplementation(() => new Promise(() => {}));
  api.put.mockResolvedValue({ data: {} });
  // jsdom can come up without localStorage; the page only needs reads to
  // answer with defaults so its saved sort preference is not a crash.
  if (!window.localStorage) {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} },
    });
  }
  window.localStorage.clear();
});

afterEach(cleanup);

describe('inventory loading placeholders', () => {
  it('fills the table body under the column header, not the space above the card', async () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/inventory']}>
        <Inventory />
      </MemoryRouter>,
    );

    const rows = await waitFor(
      () => {
        const found = container.querySelectorAll('.v2-invx-row--skeleton');
        expect(found.length).toBe(10);
        return found;
      },
      { timeout: 3000 },
    );

    const list = container.querySelector('.v2-invx-list');
    expect(list).toBeTruthy();

    const region = container.querySelector('.v2-skel-region');
    expect(region).toBeTruthy();
    expect(region.getAttribute('aria-busy')).toBe('true');
    expect(region.textContent).toContain('Loading inventory');
    expect(list.contains(region)).toBe(true);

    const header = list.querySelector('.v2-invx-header');
    expect(header).toBeTruthy();
    expect(header.nextElementSibling).toBe(region);
    expect(rows[0].children.length).toBe(header.children.length);

    // Exactly one loading region on the page, and it is the table's.
    expect(container.querySelectorAll('.v2-skel-region').length).toBe(1);
    // The generic list that used to float above the card is gone.
    expect(container.querySelectorAll('.v2-skel-list').length).toBe(0);
  });
});
