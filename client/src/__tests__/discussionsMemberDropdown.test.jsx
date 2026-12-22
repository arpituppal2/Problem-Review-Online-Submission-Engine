// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Discussions from '../v2/pages/Discussions.jsx';

expect.extend(jestDomMatchers);

vi.mock('../utils/api.js', () => ({
  default: {
    get: vi.fn().mockImplementation((url) => {
      if (url === '/discussions/summary') {
        return Promise.resolve({
          data: {
            paid: true,
            boards: [{ slug: 'general', name: 'general' }],
            members: [
              { id: 'u1', name: 'Muztaba Syed' },
              { id: 'u2', name: 'Kenneth Ren' },
              { id: 'u3', name: 'Arpit Uppal' },
              { id: 'u4', name: 'Ricky Hu' },
            ],
          },
        });
      }
      if (url.startsWith('/discussions/posts')) {
        return Promise.resolve({ data: [] });
      }
      if (url === '/discussions/conversations') {
        return Promise.resolve({ data: [] });
      }
      return Promise.resolve({ data: {} });
    }),
    post: vi.fn().mockResolvedValue({ data: { id: 'created-convo-id', messages: [{ id: 'm-new' }] } }),
    patch: vi.fn().mockResolvedValue({ data: { ok: true } }),
    delete: vi.fn().mockResolvedValue({ data: { ok: true } }),
  },
}));

vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({
    user: { id: 'u3', name: 'Arpit Uppal', initials: 'AU', isAdmin: true },
  }),
}));

vi.mock('../utils/DemoContext.jsx', () => ({
  useOptionalDemo: () => ({ isDemo: false }),
}));

describe('Discussions Member Dropdown & Instant Local Selection', () => {
  afterEach(() => {
    cleanup();
  });

  it('opens member dropdown and immediately selects members locally without waiting for server', async () => {
    render(
      <MemoryRouter initialEntries={['/discussions']}>
        <Discussions />
      </MemoryRouter>
    );

    // Wait for initial load
    await waitFor(() => {
      expect(screen.getByLabelText('New direct message')).toBeInTheDocument();
    });

    // Click "New direct message" button
    const addDmBtn = screen.getByLabelText('New direct message');
    fireEvent.click(addDmBtn);

    // Verify the combobox input renders
    const searchInput = screen.getByLabelText('Search teammates');
    expect(searchInput).toBeInTheDocument();

    // Focus or click input to open dropdown
    fireEvent.focus(searchInput);

    // Dropdown should show teammates (excluding current user u3)
    await waitFor(() => {
      expect(screen.getByText('Muztaba Syed')).toBeInTheDocument();
      expect(screen.getByText('Kenneth Ren')).toBeInTheDocument();
      expect(screen.getByText('Ricky Hu')).toBeInTheDocument();
    });

    // Click Muztaba Syed to add as member
    const muztabaOption = screen.getByText('Muztaba Syed').closest('.v2-disc-member-option');
    expect(muztabaOption).toBeInTheDocument();
    fireEvent.click(muztabaOption);

    // Immediately updates locally: chip for Muztaba Syed should appear
    expect(screen.getByLabelText('Remove Muztaba Syed')).toBeInTheDocument();

    // Select a second member: Kenneth Ren
    const kennethOption = screen.getByText('Kenneth Ren').closest('.v2-disc-member-option');
    fireEvent.click(kennethOption);

    // Immediately shows both chips locally
    expect(screen.getByLabelText('Remove Kenneth Ren')).toBeInTheDocument();

    // Remove Muztaba Syed chip
    const removeBtn = screen.getByLabelText('Remove Muztaba Syed');
    fireEvent.click(removeBtn);
    expect(screen.queryByLabelText('Remove Muztaba Syed')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Remove Kenneth Ren')).toBeInTheDocument();
  });

  it('filters teammates dynamically in dropdown as user types', async () => {
    render(
      <MemoryRouter initialEntries={['/discussions']}>
        <Discussions />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByLabelText('New direct message')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText('New direct message'));

    const searchInput = screen.getByLabelText('Search teammates');
    fireEvent.change(searchInput, { target: { value: 'Ricky' } });

    // Only Ricky Hu should appear in filtered options
    await waitFor(() => {
      expect(screen.getByText('Ricky Hu')).toBeInTheDocument();
      expect(screen.queryByText('Kenneth Ren')).not.toBeInTheDocument();
    });
  });

  it('supports keyboard navigation in member dropdown', async () => {
    render(
      <MemoryRouter initialEntries={['/discussions']}>
        <Discussions />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByLabelText('New direct message')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText('New direct message'));
    const searchInput = screen.getByLabelText('Search teammates');
    fireEvent.focus(searchInput);

    // Press ArrowDown then Enter to select first highlighted teammate
    fireEvent.keyDown(searchInput, { key: 'ArrowDown' });
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    // Should have selected a teammate
    await waitFor(() => {
      const chips = document.querySelectorAll('.v2-disc-chip');
      expect(chips.length).toBeGreaterThan(0);
    });

    // Press Backspace when input is empty to delete the chip
    fireEvent.keyDown(searchInput, { key: 'Backspace' });
    const chipsAfterBackspace = document.querySelectorAll('.v2-disc-chip');
    expect(chipsAfterBackspace.length).toBe(0);
  });
});
