// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

expect.extend(jestDomMatchers);
afterEach(cleanup);

const { get, post, put, patch } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
}));

vi.mock('../utils/api.js', () => ({
  default: { get, post, put, patch },
}));

vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({
    user: { id: 'u_challenger', name: 'Challenger Ada', organization: { name: 'Test Org' } },
  }),
}));

const mockDemoState = { isDemo: false };
vi.mock('../utils/DemoContext.jsx', () => ({
  useDemo: () => mockDemoState,
  useOptionalDemo: () => mockDemoState,
}));

vi.mock('../components/latex/LatexEditor.jsx', () => ({
  default: ({ value, onChange, label, placeholder }) => (
    <textarea
      aria-label={label}
      placeholder={placeholder}
      value={value || ''}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}));

vi.mock('../components/latex/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <span data-testid="katex">{latex}</span>,
}));

import Write from '../v2/pages/Write.jsx';
import Inventory from '../v2/pages/Inventory.jsx';
import Archive from '../v2/pages/Archive.jsx';
import Inbox from '../v2/pages/Inbox.jsx';
import Home from '../v2/pages/Home.jsx';

describe('Adversarial Stress Test: First-Problem Onboarding, Shortcuts & Real Empty States', () => {
  beforeEach(() => {
    mockDemoState.isDemo = false;
    get.mockReset();
    post.mockReset();
    put.mockReset();
    patch.mockReset();
    get.mockResolvedValue({ data: [] });
    post.mockResolvedValue({ data: {} });
    put.mockResolvedValue({ data: {} });
    patch.mockResolvedValue({ data: {} });
    window.localStorage?.clear();
  });

  describe('1. Empty Workspace Zero-Stub Verification', () => {
    it('Inventory: renders calm empty state and ZERO demo stubs when API returns []', async () => {
      get.mockResolvedValueOnce({ data: [] });

      render(
        <MemoryRouter initialEntries={['/inventory']}>
          <Inventory />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('No problems yet.')).toBeInTheDocument();
      });

      // Assert no hardcoded demo problems leak
      expect(screen.queryByText('AU-0014')).toBeNull();
      expect(screen.queryByText('ML-0021')).toBeNull();
      expect(screen.queryByText('RM-0019')).toBeNull();
      expect(screen.queryByText('CP-0009')).toBeNull();
      expect(screen.queryByText('DR-0022')).toBeNull();

      // CTA button exists
      const writeBtn = screen.getByRole('button', { name: 'Write a problem' });
      expect(writeBtn).toBeInTheDocument();
    });

    it('Inventory: renders calm empty state when API returns { problems: [] } envelope', async () => {
      get.mockResolvedValueOnce({ data: { problems: [] } });

      render(
        <MemoryRouter initialEntries={['/inventory']}>
          <Inventory />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('No problems yet.')).toBeInTheDocument();
      });
      expect(screen.queryByText('AU-0014')).toBeNull();
    });

    it('Archive: renders empty archive state and ZERO demo stubs when API returns []', async () => {
      get.mockImplementation((url) => {
        if (url === '/problems/hall-of-fame') return Promise.resolve({ data: [] });
        if (url === '/problems?stage=Archived') return Promise.resolve({ data: [] });
        if (url === '/exams') return Promise.resolve({ data: [] });
        return Promise.resolve({ data: [] });
      });

      render(
        <MemoryRouter initialEntries={['/archive?tab=archived']}>
          <Archive />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('No archived problems for this year.')).toBeInTheDocument();
      });

      // Verify no DEMO_ARCHIVED items leaked
      expect(screen.queryByText('RM-0019')).toBeNull();
      expect(screen.queryByText('CP-0031')).toBeNull();
      expect(screen.queryByText('AU-0007')).toBeNull();
      expect(screen.queryByText('ML-0014')).toBeNull();
      expect(screen.queryByText('DR-0022')).toBeNull();
      expect(screen.queryByText('A polynomial with roots in arithmetic progression')).toBeNull();
    });

    it('Archive (Published tab): renders empty state and ZERO demo stubs', async () => {
      get.mockImplementation((url) => {
        if (url === '/problems/hall-of-fame') return Promise.resolve({ data: [] });
        if (url === '/problems?stage=Archived') return Promise.resolve({ data: [] });
        if (url === '/exams') return Promise.resolve({ data: [] });
        return Promise.resolve({ data: [] });
      });

      render(
        <MemoryRouter initialEntries={['/archive?tab=published']}>
          <Archive />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('No published archive entries for this year.')).toBeInTheDocument();
      });
      expect(screen.queryByText('RM-0019')).toBeNull();
    });

    it('Archive (Hall of Fame): renders empty HoF state and ZERO demo stubs', async () => {
      get.mockImplementation((url) => {
        if (url === '/problems/hall-of-fame') return Promise.resolve({ data: [] });
        if (url === '/problems?stage=Archived') return Promise.resolve({ data: [] });
        if (url === '/exams') return Promise.resolve({ data: [] });
        return Promise.resolve({ data: [] });
      });

      render(
        <MemoryRouter initialEntries={['/archive/hall-of-fame']}>
          <Archive />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('No Hall of Fame entries for this year.')).toBeInTheDocument();
      });

      // Verify no DEMO_HOF entries leaked
      expect(screen.queryByText('RM-0019')).toBeNull();
      expect(screen.queryByText('Tangent lines to a parabola')).toBeNull();
      expect(screen.queryByText('Lattice points on x² + y² = 25')).toBeNull();
    });

    it('Inbox: renders empty state without falling back to fake STUBS', async () => {
      get.mockResolvedValueOnce({ data: { notifications: [], activeCount: 0, unreadCount: 0 } });

      render(
        <MemoryRouter initialEntries={['/inbox']}>
          <Inbox />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Inbox is empty')).toBeInTheDocument();
        expect(screen.getByText('No notifications')).toBeInTheDocument();
      });

      expect(screen.queryByText(/Rohan Mehta reviewed/i)).toBeNull();
      expect(screen.queryByText(/Sofia Alvarez accepted/i)).toBeNull();
    });

    it('does not inject local demo stubs when the API is empty', async () => {
      mockDemoState.isDemo = true;
      get.mockResolvedValueOnce({ data: [] });

      render(
        <MemoryRouter initialEntries={['/inventory']}>
          <Inventory />
        </MemoryRouter>
      );

      // Server data is the only source of truth; a stale local row set caused
      // the Inventory flash and showed people who are not in the demo workspace.
      await waitFor(() => {
        expect(screen.getByText('No problems yet.')).toBeInTheDocument();
      });
      expect(screen.queryByText('AU-0014')).toBeNull();
    });
  });

  describe('2. Write Page: Draft Shortcuts & Desktop Draft Action', () => {



    it('Full Mode: autosaves the draft while typing and keeps Add to Drafts available', async () => {
      put.mockResolvedValueOnce({ data: {} });

      render(
        <MemoryRouter initialEntries={['/write']}>
          <Write />
        </MemoryRouter>
      );

      const statementEditor = screen.getByLabelText('Problem');
      fireEvent.change(statementEditor, { target: { value: 'Full draft problem statement' } });

      // Autosave still runs; the explicit Add to Drafts control is also available.
      const addToDrafts = screen.getByRole('button', { name: 'Add to Drafts' });
      expect(addToDrafts).toBeInTheDocument();
      expect(addToDrafts).toHaveClass('btn', 'secondary');

      await waitFor(() => {
        expect(put).toHaveBeenCalledWith('/user/scratchpad', expect.objectContaining({
          content: expect.stringContaining('Full draft problem statement'),
        }));
      }, { timeout: 2500 });
      expect(post).not.toHaveBeenCalled();
    });

    it('Full Mode: ⌘S and Ctrl+S do not force a save', async () => {
      render(
        <MemoryRouter initialEntries={['/write']}>
          <Write />
        </MemoryRouter>
      );

      const statementEditor = screen.getByLabelText('Problem');
      fireEvent.change(statementEditor, { target: { value: 'Draft with Cmd+S' } });

      fireEvent.keyDown(window, { key: 's', metaKey: true });
      fireEvent.keyDown(window, { key: 's', ctrlKey: true });

      expect(post).not.toHaveBeenCalled();
    });

    it('Full Mode: ⌘↵ (Enter) does NOT trigger saveDraft in full mode (prevents accidental submission)', () => {
      render(
        <MemoryRouter initialEntries={['/write']}>
          <Write />
        </MemoryRouter>
      );

      const statementEditor = screen.getByLabelText('Problem');
      fireEvent.change(statementEditor, { target: { value: 'Typing math with newlines' } });

      // Press ⌘↵ in full mode
      fireEvent.keyDown(window, { key: 'Enter', metaKey: true });
      fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true });

      // Must not call post
      expect(post).not.toHaveBeenCalled();
    });

    it('Full Mode: shows the calm autosave error when the draft cannot be saved', async () => {
      put.mockRejectedValueOnce({});

      render(
        <MemoryRouter initialEntries={['/write']}>
          <Write />
        </MemoryRouter>
      );

      const statementEditor = screen.getByLabelText('Problem');
      fireEvent.change(statementEditor, { target: { value: 'Problem to fail save' } });

      const alert = await screen.findByRole('alert', {}, { timeout: 3000 });
      expect(alert).toHaveTextContent("Couldn't save draft. Check your connection and try again.");
    });

    it('Write: displays calm sentence-case error with role="alert" when draft is not found (404)', async () => {
      get.mockRejectedValueOnce({
        response: { status: 404, data: { error: { message: "Couldn't find this draft. It may have been deleted or moved." } } },
      });

      render(
        <MemoryRouter initialEntries={['/write/missing-draft-999']}>
          <Routes>
            <Route path="/write/:draftId" element={<Write />} />
          </Routes>
        </MemoryRouter>
      );

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent("Couldn't find this draft. It may have been deleted or moved.");
    });
  });

  describe('3. Home Setup Checklist Removal Behavior', () => {
    it('ensures setup checklist is removed from the home workspace per user directive', async () => {
      get.mockImplementation((url) => {
        if (url === '/home') {
          return Promise.resolve({
            data: {
              setup: {
                visible: true,
                hidden: false,
                eligible: true,
                items: [
                  { key: 'inviteTeam', label: 'Invite your team', done: false },
                  { key: 'topics', label: 'Choose topics', done: false },
                ],
              },
            },
          });
        }
        return Promise.resolve({ data: [] });
      });

      render(
        <MemoryRouter initialEntries={['/home']}>
          <Home />
        </MemoryRouter>
      );

      // Per user directive: NO SETUP CHECKLIST ON THE MAIN PAGE, REMOVE THAT.
      expect(screen.queryByRole('button', { name: 'Show setup checklist' })).toBeNull();
      expect(screen.queryByText('Invite your team')).toBeNull();
    });

    it('does NOT render "Show setup checklist" button when workspace is not eligible (setup.eligible === false)', async () => {
      get.mockImplementation((url) => {
        if (url === '/home') {
          return Promise.resolve({
            data: {
              setup: {
                visible: false,
                hidden: true,
                eligible: false,
                items: [],
              },
            },
          });
        }
        return Promise.resolve({ data: [] });
      });

      render(
        <MemoryRouter initialEntries={['/home']}>
          <Home />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.queryByRole('button', { name: 'Show setup checklist' })).toBeNull();
      });
    });
  });
});
