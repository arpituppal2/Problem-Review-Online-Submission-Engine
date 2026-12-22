// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  peek: vi.fn(),
  put: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 'u1', name: 'Author Alice' } }),
}));
vi.mock('../utils/DemoContext.jsx', () => ({
  useDemo: () => ({ isDemo: false }),
  useOptionalDemo: () => ({ isDemo: false }),
}));
vi.mock('../v2/shell/Header.jsx', () => ({
  default: ({ title }) => <header>{title}</header>,
}));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <span>{latex}</span>,
}));
vi.mock('../v2/components/ProblemPeek.jsx', () => ({ default: () => null }));

import Inventory from '../v2/pages/Inventory.jsx';

const problem = (index, overrides = {}) => ({
  id: `p-${index}`,
  displayId: `AL-${String(index).padStart(4, '0')}`,
  latex: `Problem ${index}`,
  stage: 'Draft',
  rating: 1500,
  topics: ['Algebra'],
  author: { id: 'u1', firstName: 'Author', lastName: 'Alice' },
  createdAt: `2026-11-${String((index % 28) + 1).padStart(2, '0')}T10:00:00.000Z`,
  updatedAt: `2026-12-01T10:00:00.000Z`,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  api.peek.mockReturnValue(null);
  api.get.mockResolvedValue({ data: [] });
  api.put.mockResolvedValue({ data: {} });
});

afterEach(cleanup);

const renderInventory = () =>
  render(
    <MemoryRouter initialEntries={['/inventory']}>
      <Inventory />
    </MemoryRouter>,
  );

describe('inventory audit fixes', () => {
  it('pages past the 200-row server cap so older problems are loaded', async () => {
    const pageOne = Array.from({ length: 200 }, (_, i) => problem(i + 1));
    const pageTwo = Array.from({ length: 50 }, (_, i) => problem(201 + i));
    api.get.mockImplementation((url, config) => {
      if (url !== '/problems') return Promise.resolve({ data: [] });
      if (config?.params?.stage === 'Archived') return Promise.resolve({ data: [] });
      const page = config?.params?.page;
      if (page === 1) return Promise.resolve({ data: pageOne });
      if (page === 2) return Promise.resolve({ data: pageTwo });
      return Promise.resolve({ data: [] });
    });

    const { container } = renderInventory();

    await waitFor(() => expect(screen.getByText('AL-0250')).toBeInTheDocument());
    expect(container.querySelectorAll('.v2-invx-row')).toHaveLength(250);
    expect(api.get).toHaveBeenCalledWith(
      '/problems',
      expect.objectContaining({ params: expect.objectContaining({ limit: 200, page: 2 }) }),
    );
  });

  it('does not accept a cached snapshot as the live result', async () => {
    api.peek.mockImplementation((url, config) => {
      if (url !== '/problems') return null;
      return config?.params?.stage === 'Archived'
        ? { data: [] }
        : { data: [problem(1, { displayId: 'OLD-0001', latex: 'Old snapshot' })] };
    });
    api.get.mockImplementation((url, config) => {
      if (url !== '/problems' || config?.params?.stage === 'Archived') {
        return Promise.resolve({ data: [] });
      }
      return Promise.resolve({
        data: [problem(2, { displayId: 'NEW-0002', latex: 'Live answer' })],
      });
    });

    renderInventory();

    await waitFor(() => expect(screen.getByText('NEW-0002')).toBeInTheDocument());
    expect(screen.queryByText('OLD-0001')).toBeNull();
  });

  it('keeps Published on the board and saves valid stages with baseUpdatedAt', async () => {
    const published = problem(3, {
      displayId: 'PUB-0003',
      stage: 'Published',
      createdAt: '2026-12-02T10:00:00.000Z',
    });
    const draft = problem(1, {
      displayId: 'DRA-0001',
      stage: 'Draft',
      createdAt: '2026-12-03T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    });
    api.get.mockImplementation((url) => {
      if (url === '/problems') return Promise.resolve({ data: [published, draft] });
      return Promise.resolve({ data: [] });
    });

    const { container } = renderInventory();
    await waitFor(() => expect(screen.getByText('DRA-0001')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Display options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Board' }));

    expect(
      container.querySelector('.v2-invx-board__col[aria-label="Published, 1 problems"]'),
    ).toBeTruthy();

    const dataTransfer = {
      data: {},
      setData(key, value) {
        this.data[key] = value;
      },
      getData(key) {
        return this.data[key] || '';
      },
    };
    const card = container.querySelector(
      '.v2-invx-board__col[aria-label="Draft, 1 problems"] .v2-invx-card',
    );
    const target = container.querySelector('[aria-label="In review, 0 problems"]');
    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });

    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/problems/DRA-0001', {
        stage: 'Needs Review',
        baseUpdatedAt: '2026-12-01T10:00:00.000Z',
      }),
    );
  });
});
