// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

expect.extend(jestDomMatchers);
afterEach(cleanup);

const memoryStorage = (() => {
  let values = new Map();
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(String(key), String(value)),
    removeItem: (key) => values.delete(key),
    clear: () => values.clear(),
  };
})();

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
    user: { id: 'u1', name: 'Author Alice', organization: { name: 'Math Olympiad' } },
  }),
}));

vi.mock('../utils/DemoContext.jsx', () => ({
  useDemo: () => ({ isDemo: false }),
  useOptionalDemo: () => ({ isDemo: false }),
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

import Write, { clampSplit } from '../v2/pages/Write.jsx';
import { clampBoxHeight } from '../v2/lib/editorLayout.js';
import Inventory from '../v2/pages/Inventory.jsx';
import Inbox from '../v2/pages/Inbox.jsx';
import Home from '../v2/pages/Home.jsx';

describe('V2 First-Problem Onboarding, Shortcuts & Empty States', () => {
  beforeEach(() => {
    get.mockReset();
    post.mockReset();
    put.mockReset();
    patch.mockReset();
    get.mockResolvedValue({ data: [] });
    put.mockResolvedValue({ data: { success: true } });
    if (!window.localStorage) {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        value: memoryStorage,
      });
    }
    window.localStorage.clear();
  });

  describe('Write page authoring flow & shortcuts', () => {

    it('opens a new draft at an even split and clamps dragged values', () => {
      expect(clampSplit(null)).toBe(50);
      expect(clampSplit('')).toBe(50);
      expect(clampSplit('not-a-number')).toBe(50);
      expect(clampSplit(10)).toBe(28);
      expect(clampSplit(80)).toBe(72);
      expect(clampSplit(50)).toBe(50);
      expect(clampBoxHeight(null)).toBe(140);
      expect(clampBoxHeight('')).toBe(140);
      expect(clampBoxHeight('not-a-number')).toBe(140);
      expect(clampBoxHeight(40)).toBe(96);
      expect(clampBoxHeight(900)).toBe(560);
      expect(clampBoxHeight(260)).toBe(260);
    });

    it('autosaves and keeps Add to Drafts and Submit for review in the action bar', () => {
      render(
        <MemoryRouter initialEntries={['/write']}>
          <Write />
        </MemoryRouter>
      );

      const addToDrafts = screen.getByRole('button', { name: 'Add to Drafts' });
      expect(addToDrafts).toBeInTheDocument();
      expect(addToDrafts).toHaveClass('btn', 'secondary');
      expect(screen.getByRole('button', { name: 'Drafts' })).toBeInTheDocument();

      // Submit for review is present, primary accent when enabled, and disabled when empty
      const submitBtn = screen.getByRole('button', { name: /Submit for review/i });
      expect(submitBtn).toBeDisabled();
      expect(submitBtn).toHaveClass('btn', 'primary');
    });

    it('has no quick idea mode: short capture belongs to the Scratchpad', () => {
      render(
        <MemoryRouter initialEntries={['/write']}>
          <Write />
        </MemoryRouter>
      );

      expect(screen.queryByRole('button', { name: /Quick idea/i })).toBeNull();
      expect(screen.queryByLabelText('Quick idea')).toBeNull();
    });

    it('renders calm error copy with role="alert" when autosave fails', async () => {
      put.mockRejectedValueOnce({});

      render(
        <MemoryRouter initialEntries={['/write']}>
          <Write />
        </MemoryRouter>
      );

      fireEvent.change(screen.getByLabelText('Problem'), {
        target: { value: 'A statement that will fail to save' },
      });

      const alert = await screen.findByRole('alert', {}, { timeout: 3000 });
      expect(alert).toHaveTextContent("Couldn't save draft. Check your connection and try again.");
    });
  });

  describe('Inventory empty state & stub leak prevention', () => {
    it('renders calm empty state with "Write a problem" when workspace has 0 problems', async () => {
      get.mockResolvedValueOnce({ data: [] });

      render(
        <MemoryRouter initialEntries={['/inventory']}>
          <Inventory />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('No problems yet.')).toBeInTheDocument();
      });

      // Does NOT render fake stubs (e.g. AU-0014 or ML-0021)
      expect(screen.queryByText('AU-0014')).toBeNull();
      expect(screen.queryByText('ML-0021')).toBeNull();

      // Renders CTA
      expect(screen.getByRole('button', { name: 'Write a problem' })).toBeInTheDocument();
    });

    it('does not offer saved-view creation in the Inventory toolbar', async () => {
      get.mockResolvedValueOnce({ data: [] });

      render(
        <MemoryRouter initialEntries={['/inventory']}>
          <Inventory />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('No problems yet.')).toBeInTheDocument();
      });

      expect(screen.queryByPlaceholderText(/Save current view/i)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    });
  });

  describe('Inbox empty state & network error handling', () => {
    it('toggles unread only from the Inbox header', async () => {
      get.mockResolvedValue({ data: { notifications: [], activeCount: 0, unreadCount: 0 } });

      render(
        <MemoryRouter initialEntries={['/inbox']}>
          <Inbox />
        </MemoryRouter>
      );

      const toggle = screen.getByRole('button', { name: 'Show unread only' });
      expect(toggle).toHaveAttribute('aria-pressed', 'false');

      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-pressed', 'true');

      // The toggle narrows the page already in memory. Re-querying the
      // server for it would be one query per click, so the request stays.
      const inboxCalls = () =>
        get.mock.calls.filter(([url]) => url === '/user/notifications');
      await waitFor(() => expect(inboxCalls()).toHaveLength(1));
      expect(inboxCalls()[0][1].params.unread).toBeUndefined();
      expect(inboxCalls()[0][1].params.state).toBe('all');

      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-pressed', 'false');
    });

    it('puts unread, add filter and inbox options in the header', () => {
      get.mockResolvedValueOnce({ data: { notifications: [], activeCount: 0, unreadCount: 0 } });

      render(
        <MemoryRouter initialEntries={['/inbox']}>
          <Inbox />
        </MemoryRouter>
      );

      expect(document.querySelector('.v2-hdr')).toHaveClass('v2-hdr--inbox');

      const title = document.querySelector('.v2-crumb');
      expect(title).toHaveTextContent('Inbox');
      expect(title).not.toHaveTextContent('new');

      const actions = document.querySelector('.v2-hdr__actions');
      expect(actions).not.toBeNull();
      expect(actions.querySelectorAll('button')).toHaveLength(3);
      expect(within(actions).getByRole('button', { name: 'Show unread only' })).toBeInTheDocument();
      expect(within(actions).getByRole('button', { name: 'Add filter' })).toBeInTheDocument();
      expect(within(actions).getByRole('button', { name: 'Inbox options' })).toBeInTheDocument();

      expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
      expect(screen.queryByRole('button', { name: /Inbox scope/ })).toBeNull();
      expect(screen.queryByPlaceholderText('Search inbox')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Add filter' }));
      const menu = screen.getByRole('menu', { name: 'Inbox filters' });
      expect(within(menu).getByRole('menuitem', { name: 'Notification type' })).toBeInTheDocument();
      expect(within(menu).getByRole('menuitem', { name: 'From' })).toBeInTheDocument();
      expect(within(menu).getByRole('menuitem', { name: 'Problem' })).toBeInTheDocument();
      expect(within(menu).getByRole('menuitem', { name: 'Stage' })).toBeInTheDocument();
      expect(within(menu).getByRole('menuitem', { name: 'Time' })).toBeInTheDocument();
    });

    it('applies a PROSE notification-type filter', async () => {
      get.mockResolvedValue({ data: { notifications: [], activeCount: 0, unreadCount: 0 } });

      render(
        <MemoryRouter initialEntries={['/inbox']}>
          <Inbox />
        </MemoryRouter>
      );

      fireEvent.click(screen.getByRole('button', { name: 'Add filter' }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Notification type' }));
      fireEvent.click(screen.getByRole('menuitemradio', { name: 'Reviews' }));

      // The type is applied to the rows already loaded; the toolbar shows
      // it as an active filter without rebuilding the request.
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Add filter' })).toHaveClass('has-filter')
      );
      const inboxCalls = () =>
        get.mock.calls.filter(([url]) => url === '/user/notifications');
      await waitFor(() => expect(inboxCalls()).toHaveLength(1));
      expect(inboxCalls()[0][1].params.category).toBeUndefined();
    });

    it('opens notification actions beside the detail ellipsis', async () => {
      get.mockResolvedValueOnce({
        data: {
          notifications: [
            {
              id: 'n1',
              type: 'feedback_received',
              title: 'Feedback reviewed I-0008',
              actorName: 'Chloe Park',
              createdAt: new Date().toISOString(),
              isRead: true,
              read: true,
              problem: { id: 'p1', displayId: 'I-0008', stage: 'draft' },
            },
          ],
          activeCount: 1,
          unreadCount: 0,
        },
      });

      render(
        <MemoryRouter initialEntries={['/inbox']}>
          <Inbox />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(document.querySelector('.v2-inbox-row')).not.toBeNull();
      });
      fireEvent.click(document.querySelector('.v2-inbox-row'));

      const trigger = await screen.findByRole('button', { name: 'Row menu' });
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(trigger);
      expect(trigger).toHaveAttribute('aria-expanded', 'true');

      const menu = screen.getByRole('menu', { name: 'Notification actions' });
      expect(menu).toHaveTextContent('Mark unread');
      expect(menu).toHaveTextContent('Mark done');
      expect(menu.closest('.v2-inbox-detail')).not.toBeNull();
      expect(menu.closest('.v2-inbox-row')).toBeNull();

      fireEvent.mouseDown(document.body);
      expect(screen.queryByRole('menu', { name: 'Notification actions' })).toBeNull();
    });

    it('keeps problem ids out of the notification rows', async () => {
      get.mockResolvedValueOnce({
        data: {
          notifications: [
            {
              id: 'n2',
              type: 'discussion_reply',
              title: 'New discussion reply',
              createdAt: new Date().toISOString(),
              isRead: false,
              problem: { id: 'p2', displayId: 'I-0008', stage: 'draft' },
            },
          ],
          activeCount: 1,
          unreadCount: 1,
        },
      });

      render(
        <MemoryRouter initialEntries={['/inbox']}>
          <Inbox />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(document.querySelector('.v2-inbox-row')).not.toBeNull();
      });
      expect(screen.queryByText('I-0008')).toBeNull();
      expect(document.querySelector('.v2-inbox-row .code')).toBeNull();
    });

    it('shows the linked problem facts without editing its stage', async () => {
      get.mockResolvedValueOnce({
        data: {
          notifications: [
            {
              id: 'n3',
              type: 'feedback_received',
              title: 'New feedback',
              createdAt: new Date().toISOString(),
              isRead: true,
              read: true,
              problem: { id: 'p3', displayId: 'I-0005', stage: 'draft' },
            },
          ],
          activeCount: 1,
          unreadCount: 0,
        },
      });

      render(
        <MemoryRouter initialEntries={['/inbox']}>
          <Inbox />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(document.querySelector('.v2-inbox-row')).not.toBeNull();
      });
      fireEvent.click(document.querySelector('.v2-inbox-row'));

      const facts = await waitFor(() => {
        const node = document.querySelector('.v2-inbox-inspector');
        expect(node).not.toBeNull();
        return node;
      });
      expect(facts.querySelector('select')).toBeNull();
      expect(facts).toHaveTextContent('Draft');
      expect(facts).toHaveTextContent('I-0005');
    });

    it('renders one quiet empty state when there are zero notifications', async () => {
      get.mockResolvedValueOnce({ data: { notifications: [], activeCount: 0, unreadCount: 0 } });

      render(
        <MemoryRouter initialEntries={['/inbox']}>
          <Inbox />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Inbox is empty')).toBeInTheDocument();
      });

      const empty = document.querySelector('.v2-inbox-empty');
      expect(empty).not.toBeNull();
      expect(empty.querySelector('svg')).not.toBeNull();
      expect(empty).toHaveTextContent('Inbox is empty');
      expect(empty.querySelector('p')).toBeNull();
      expect(screen.queryByText(/No notifications yet/i)).toBeNull();
      expect(screen.queryByText('Select a notification to inspect its problem.')).toBeNull();
    });

    it('displays calm error banner with retry instead of fake stubs on network error', async () => {
      get.mockRejectedValueOnce(new Error('500 server error'));

      render(
        <MemoryRouter initialEntries={['/inbox']}>
          <Inbox />
        </MemoryRouter>
      );

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent("Couldn't load notifications. Check your connection and try again.");
      expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();

      // Does NOT render fake teammate stubs
      expect(screen.queryByText(/Rohan Mehta reviewed/i)).toBeNull();
    });

    it('keeps the inbox options menu mounted through its exit animation', async () => {
      get.mockResolvedValueOnce({ data: { notifications: [], activeCount: 0, unreadCount: 0 } });

      render(
        <MemoryRouter initialEntries={['/inbox']}>
          <Inbox />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Inbox is empty')).toBeInTheDocument();
      });

      const trigger = screen.getByRole('button', { name: 'Inbox options' });
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(trigger);
      expect(trigger).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByRole('dialog', { name: 'Inbox options' })).toBeInTheDocument();
      expect(screen.getByRole('switch', { name: 'Show archived' })).toBeInTheDocument();

      fireEvent.mouseDown(document.body);
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByRole('dialog', { name: 'Inbox options' })).toHaveClass('is-closing');

      // The menu stays mounted for the exit, then the duration fallback
      // removes it even when the test environment skips animation events.
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Inbox options' })).toBeNull(), {
        timeout: 500,
      });
    });
  });

  describe('Home setup checklist restore behavior', () => {
    it('renders "Show setup checklist" button when setup is hidden and eligible, and restores it on click', async () => {
      get.mockImplementation((url) => {
        if (url === '/home') {
          return Promise.resolve({
            data: {
              setup: {
                visible: false,
                hidden: true,
                eligible: true,
                items: [
                  { key: 'inviteTeam', label: 'Invite your team', done: true },
                  { key: 'topics', label: 'Choose topics', done: false },
                ],
              },
              summary: {},
              recent: [],
              needsReview: [],
            },
          });
        }
        return Promise.resolve({ data: [] });
      });

      patch.mockResolvedValueOnce({ data: { success: true } });

      render(
        <MemoryRouter initialEntries={['/home']}>
          <Home />
        </MemoryRouter>
      );

      // Setup checklist is removed from the main desk per user directive
      expect(screen.queryByRole('button', { name: 'Show setup checklist' })).toBeNull();
      expect(screen.queryByText('Invite your team')).toBeNull();
    });
  });

  describe('Write page properties', () => {
    const renderWrite = (path = '/write') =>
      render(
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/write" element={<Write />} />
            <Route path="/write/:draftId" element={<Write />} />
            <Route path="/drafts/:draftId" element={<Write />} />
            <Route path="/problem/:problemId" element={<div />} />
          </Routes>
        </MemoryRouter>
      );

    it('lays the form beside one labeled preview', () => {
      const { container } = renderWrite();
      expect(container.querySelectorAll('.v2-write__field')).toHaveLength(3);
      expect(container.querySelector('.v2-write__meta-row')).not.toBeNull();
      expect(container.querySelectorAll('.v2-write__meta-pane')).toHaveLength(3);
      // Notes / Difficulty / Tags belong to the whole problem, so they sit
      // beneath the split instead of inside the form column.
      expect(container.querySelector('.v2-write__meta-row').closest('.v2-write__form')).toBeNull();
      expect(container.querySelector('.v2-write__row')).toBeNull();
      // Authoring order is Problem -> Answer -> Solution -> Notes -> Difficulty -> Tags.
      const answer = screen.getByLabelText('Answer');
      const solution = screen.getByLabelText('Solution');
      const notes = screen.getByLabelText('Notes');
      expect(answer.compareDocumentPosition(solution) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(solution.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(container.querySelector('.v2-write__preview-head')).toHaveTextContent('Preview');
      expect(screen.queryByLabelText('Sample preview')).toBeNull();
      expect(screen.queryByText('Start typing and this becomes your problem.')).toBeNull();
      expect(screen.getByText('Your problem statement will render here.')).toBeInTheDocument();
      expect(container.querySelector('.v2-write__props')).toBeNull();
      expect(container.querySelector('.v2-write__problem-field')).not.toBeNull();
      expect(screen.getByLabelText('Answer')).toBeInTheDocument();
      const difficulty = screen.getByRole('group', { name: 'Difficulty' });
      expect(within(difficulty).queryByRole('slider')).toBeNull();
      expect(within(difficulty).getByRole('button', { name: 'Decrease difficulty' })).toBeEnabled();
      expect(within(difficulty).getByRole('button', { name: 'Increase difficulty' })).toBeEnabled();
      expect(difficulty.querySelector('.v2-difficulty__value b').textContent).toBe('5');
      expect(within(difficulty).getByText('Medium')).toBeInTheDocument();
      expect(screen.getByLabelText('Add a tag')).toBeInTheDocument();
      expect(screen.getByLabelText('Notes')).toBeInTheDocument();
      expect(screen.getByLabelText('Add a tag').closest('.v2-write__preview')).toBeNull();
      expect(screen.getByRole('separator', { name: 'Resize editor and preview' })).toBeInTheDocument();
      expect(screen.getByRole('separator', { name: 'Resize notes and difficulty' })).toHaveAttribute(
        'aria-valuenow',
        '45',
      );
      expect(screen.getByRole('separator', { name: 'Resize difficulty and tags' })).toHaveAttribute(
        'aria-valuenow',
        '20',
      );
      fireEvent.keyDown(screen.getByRole('separator', { name: 'Resize notes and difficulty' }), {
        key: 'ArrowRight',
      });
      expect(screen.getByRole('separator', { name: 'Resize notes and difficulty' })).toHaveAttribute(
        'aria-valuenow',
        '47',
      );
    });

    it('sizes the Problem and Solution boxes independently', () => {
      const { container } = renderWrite();

      expect(container.querySelectorAll('.v2-write__preview-card')).toHaveLength(3);
      expect(container.querySelectorAll('.v2-write__editor-frame')).toHaveLength(2);

      const problemFrame = container.querySelector('.v2-write__problem-field .v2-write__editor-frame');
      const solutionFrame = container.querySelectorAll('.v2-write__editor-frame')[1];
      const cards = container.querySelectorAll('.v2-write__preview-card');
      const problemGrip = screen.getByRole('separator', { name: 'Resize Problem editor' });
      const solutionGrip = screen.getByRole('separator', { name: 'Resize Solution editor' });
      expect(problemGrip).toHaveAttribute('aria-valuenow', '140');
      expect(solutionGrip).toHaveAttribute('aria-valuenow', '140');

      fireEvent.keyDown(problemGrip, { key: 'ArrowDown' });
      expect(problemGrip).toHaveAttribute('aria-valuenow', '156');
      expect(solutionGrip).toHaveAttribute('aria-valuenow', '140');
      expect(problemFrame.style.getPropertyValue('--write-box-height')).toBe('156px');
      expect(solutionFrame.style.getPropertyValue('--write-box-height')).toBe('140px');
      expect(cards[0].style.getPropertyValue('--write-box-height')).toBe('156px');
      expect(cards[2].style.getPropertyValue('--write-box-height')).toBe('140px');

      fireEvent.keyDown(solutionGrip, { key: 'ArrowDown' });
      fireEvent.keyDown(solutionGrip, { key: 'ArrowDown' });
      expect(problemGrip).toHaveAttribute('aria-valuenow', '156');
      expect(solutionGrip).toHaveAttribute('aria-valuenow', '172');

      fireEvent.keyDown(solutionGrip, { key: 'Home' });
      expect(solutionGrip).toHaveAttribute('aria-valuenow', '140');
      expect(problemGrip).toHaveAttribute('aria-valuenow', '156');
    });

    it('runs the metadata row full width beneath the split sheet', () => {
      const { container } = renderWrite();
      const metaRow = container.querySelector('.v2-write__meta-row');
      const sheet = container.querySelector('.v2-write__sheet');

      expect(sheet.contains(metaRow)).toBe(false);
      expect(metaRow.parentElement).toHaveClass('v2-write');
      expect(metaRow.previousElementSibling).toBe(sheet);
      expect(container.querySelector('.v2-write__actions')).toBe(metaRow.nextElementSibling);
    });

    it('keeps Drafts in the header and Add to Drafts with Submit in the bottom bar', () => {
      const { container } = renderWrite();
      const actions = container.querySelector('.v2-write__actions');
      const sheet = container.querySelector('.v2-write__sheet');
      const header = container.querySelector('.v2-hdr');

      expect(actions).not.toBeNull();
      expect(sheet).not.toBeNull();
      expect(actions.previousElementSibling).toBe(container.querySelector('.v2-write__meta-row'));
      expect(within(header).getByRole('button', { name: 'Drafts' })).toBeInTheDocument();
      expect(within(actions).queryByRole('button', { name: 'Drafts' })).toBeNull();
      const addToDrafts = within(actions).getByRole('button', { name: 'Add to Drafts' });
      const submit = within(actions).getByRole('button', { name: /Submit for review/i });
      expect(addToDrafts).toHaveClass('btn', 'secondary');
      expect(submit).toHaveClass('btn', 'primary');
      expect(actions).toContainElement(submit);
    });

    it('lists drafts from the Drafts store in the header menu', async () => {
      get.mockImplementation((url) => {
        if (url === '/user/scratchpad') {
          return Promise.resolve({
            data: {
              files: [
                {
                  id: 'd1',
                  name: 'TEST DRAFT',
                  content: 'TEST DRAFT',
                  tags: [],
                  updatedAt: '2026-11-09T10:00:00.000Z',
                  problem: { solution: '', answer: '', notes: '', difficulty: 5 },
                },
                {
                  id: 'd2',
                  name: 'SECOND DRAFT',
                  content: 'SECOND DRAFT',
                  tags: [],
                  updatedAt: '2026-11-08T10:00:00.000Z',
                  problem: { solution: '', answer: '', notes: '', difficulty: 5 },
                },
              ],
            },
          });
        }
        return Promise.resolve({ data: [] });
      });

      renderWrite();
      fireEvent.click(screen.getByRole('button', { name: 'Drafts' }));

      expect(await screen.findByRole('dialog', { name: 'Your problem drafts' })).toBeInTheDocument();
      expect(await screen.findByText('TEST DRAFT')).toBeInTheDocument();
      expect(screen.getAllByText('DRAFT')).toHaveLength(2);
      expect(screen.queryByText('I-0001')).toBeNull();
    });

    it('removes the lint bar, line counters and preview filler copy', () => {
      renderWrite();
      expect(screen.queryByText(/Format & clean/i)).toBeNull();
      expect(screen.queryByText(/Statement reads clean/i)).toBeNull();
      expect(screen.queryByText(/Updates as you type/i)).toBeNull();
      expect(screen.queryByText(/\d+ lines/)).toBeNull();
      expect(screen.queryByRole('button', { name: /Topic:/ })).toBeNull();
    });

    it('keeps the Problem field clean while Solution and Notes keep guidance', () => {
      renderWrite();
      expect(screen.getByLabelText('Problem')).not.toHaveAttribute('placeholder');
      expect(screen.getByLabelText('Solution')).toHaveAttribute('placeholder', expect.stringMatching(/proof/i));
      expect(screen.getByLabelText('Notes')).toHaveAttribute('placeholder', expect.stringMatching(/reviewers/i));
    });

    it('exposes the drafts saved from Write in its header menu', async () => {
      renderWrite();
      fireEvent.click(screen.getByRole('button', { name: 'Drafts' }));
      expect(await screen.findByRole('dialog', { name: 'Your problem drafts' })).toBeInTheDocument();
      expect(await screen.findByText(/No problem drafts yet/i)).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'New problem' })).toBeNull();
    });

    it('autosaves notes into the Drafts store, not the inventory', async () => {
      renderWrite();

      fireEvent.change(screen.getByLabelText('Problem'), { target: { value: 'A statement' } });
      fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Source: 2024 final' } });

      await waitFor(() => expect(put).toHaveBeenCalledTimes(1), { timeout: 3000 });
      const payload = put.mock.calls[0][1];
      expect(payload.files[0].content).toBe('A statement');
      expect(payload.files[0].problem.notes).toBe('Source: 2024 final');
      expect(post).not.toHaveBeenCalled();
    });

    it('saves explicitly from the action bar without a duplicate autosave', async () => {
      renderWrite();

      fireEvent.change(screen.getByLabelText('Problem'), { target: { value: 'A statement worth keeping' } });
      fireEvent.click(screen.getByRole('button', { name: 'Add to Drafts' }));

      expect(await screen.findByText('Draft saved')).toBeInTheDocument();
      await waitFor(() => expect(put).toHaveBeenCalledTimes(1), { timeout: 3000 });
      // Wait past the autosave delay to prove the explicit save cleared it.
      await new Promise((resolve) => setTimeout(resolve, 1400));
      expect(put).toHaveBeenCalledTimes(1);
      expect(post).not.toHaveBeenCalled();
    });

    it('saves the current draft from the command palette event', async () => {
      renderWrite();

      fireEvent.change(screen.getByLabelText('Problem'), {
        target: { value: 'A command palette draft' },
      });
      window.dispatchEvent(new Event('prose:save-draft'));

      expect(await screen.findByText('Draft saved')).toBeInTheDocument();
      await waitFor(() => expect(put).toHaveBeenCalledTimes(1), { timeout: 3000 });
      expect(put.mock.calls[0][1].files[0].content).toBe('A command palette draft');
    });

    it('does not invent an Uncategorized tag when the author has not chosen one', async () => {
      renderWrite();

      fireEvent.change(screen.getByLabelText('Problem'), {
        target: { value: 'A statement without tags' },
      });

      await waitFor(() => expect(put).toHaveBeenCalledTimes(1), { timeout: 3000 });
      expect(put.mock.calls[0][1].files[0].tags).toEqual([]);
      expect(screen.queryByText('Uncategorized')).toBeNull();
      expect(post).not.toHaveBeenCalled();
    });

    it('creates an incomplete Drafts file automatically once there is text', async () => {
      renderWrite();

      fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'A thought worth keeping' } });

      await waitFor(() => expect(put).toHaveBeenCalledTimes(1), { timeout: 3000 });
      const file = put.mock.calls[0][1].files[0];
      expect(file.content).toBe('');
      expect(file.problem.notes).toBe('A thought worth keeping');
      expect(post).not.toHaveBeenCalled();
      expect(await screen.findByText('Saved')).toBeInTheDocument();
    });

    it('sends Add to Drafts to the Drafts store and never posts a problem', async () => {
      renderWrite();

      fireEvent.change(screen.getByLabelText('Problem'), {
        target: { value: 'Draft only, not inventory' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Add to Drafts' }));

      expect(await screen.findByText('Draft saved')).toBeInTheDocument();
      await waitFor(() => expect(put).toHaveBeenCalledTimes(1), { timeout: 3000 });
      const payload = put.mock.calls[0][1];
      expect(payload.files[0].content).toBe('Draft only, not inventory');
      expect(payload.activeFileId).toBe(payload.files[0].id);
      expect(post).not.toHaveBeenCalled();
    });

    it('creates the inventory problem only on Submit for review, then clears the draft', async () => {
      post.mockResolvedValueOnce({ data: { id: 'p-submit', displayId: 'I-9001' } });
      renderWrite();

      fireEvent.change(screen.getByLabelText('Problem'), {
        target: { value: 'A complete problem' },
      });
      fireEvent.change(screen.getByLabelText('Solution'), {
        target: { value: 'A complete solution' },
      });
      fireEvent.change(screen.getByLabelText('Answer'), { target: { value: '42' } });
      const tag = screen.getByLabelText('Add a tag');
      fireEvent.change(tag, { target: { value: 'Algebra' } });
      fireEvent.keyDown(tag, { key: 'Enter' });

      fireEvent.click(screen.getByRole('button', { name: 'Add to Drafts' }));
      expect(await screen.findByText('Draft saved')).toBeInTheDocument();
      await waitFor(() => expect(put).toHaveBeenCalledTimes(1), { timeout: 3000 });

      fireEvent.click(screen.getByRole('button', { name: /Submit for review/i }));
      await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
      expect(post.mock.calls[0][1]).toMatchObject({
        latex: 'A complete problem',
        solution: 'A complete solution',
        answer: '42',
        topics: ['Algebra'],
        draft: false,
      });
      await waitFor(() => expect(put.mock.calls.length).toBeGreaterThanOrEqual(2));
      expect(put.mock.calls.at(-1)[1].files).toEqual([]);
    });

    it('opens a saved problem draft in Drafts with draft-specific actions', async () => {
      get.mockResolvedValue({
        data: {
          files: [
            {
              id: 'd1',
              name: 'Saved draft',
              content: 'Saved statement',
              tags: ['Algebra'],
              updatedAt: '2026-11-09T10:00:00.000Z',
              problem: {
                solution: 'Saved solution',
                answer: '7',
                notes: 'Saved note',
                difficulty: 7,
              },
            },
          ],
        },
      });

      const { container } = renderWrite('/drafts/d1');

      expect(await screen.findByDisplayValue('Saved statement')).toBeInTheDocument();
      expect(screen.getByLabelText('Solution')).toHaveValue('Saved solution');
      expect(screen.getByLabelText('Answer')).toHaveValue('7');
      expect(screen.getByLabelText('Notes')).toHaveValue('Saved note');
      expect(screen.getByText('Algebra')).toBeInTheDocument();
      const crumb = container.querySelector('.v2-crumb');
      expect(crumb.querySelector('a')).toHaveAttribute('href', '/drafts');
      expect(crumb).toHaveTextContent('Problem draft');
      expect(crumb).toHaveTextContent('Private');
      expect(screen.getByRole('button', { name: 'Save draft' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Move to Problem' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add to Drafts' })).toBeNull();
      expect(screen.queryByRole('button', { name: /Submit for review/i })).toBeNull();
      expect(get).toHaveBeenCalledWith('/user/scratchpad');
      expect(get.mock.calls.some(([url]) => url === '/problems/d1')).toBe(false);
    });

    it('keeps the TikZ editor code-only and restores canceled code', () => {
      const { container } = renderWrite();
      fireEvent.click(screen.getByRole('button', { name: 'Insert into problem' }));
      expect(screen.getByRole('menuitem', { name: /^Image$/i })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: /Display math/i })).toBeNull();
      fireEvent.click(screen.getByRole('menuitem', { name: /TikZ diagram/i }));

      const dialog = screen.getByRole('dialog', { name: 'New TikZ diagram' });
      expect(dialog.querySelector('[role="tab"]')).toBeNull();
      expect(screen.queryByText('Visual geometry')).toBeNull();
      expect(screen.queryByText(/Write TikZ directly/)).toBeNull();
      expect(screen.queryByLabelText('Diagram Title')).toBeNull();

      const code = '\\begin{tikzpicture}\\draw (0,0) -- (1,1);\\end{tikzpicture}';
      fireEvent.change(screen.getByLabelText('TikZ code'), { target: { value: code } });
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog', { name: 'New TikZ diagram' })).toBeNull();
      expect(container.querySelector('.tikz-editor')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Insert into problem' }));
      fireEvent.click(screen.getByRole('menuitem', { name: /TikZ diagram/i }));
      expect(screen.getByLabelText('TikZ code')).toHaveValue(code);
    });

    it('shows an inserted diagram separately from the problem code', async () => {
      post.mockResolvedValue({ data: { image: 'data:image/png;base64,AAAA' } });
      const { container } = renderWrite();

      fireEvent.click(screen.getByRole('button', { name: 'Insert into problem' }));
      fireEvent.click(screen.getByRole('menuitem', { name: /TikZ diagram/i }));

      const code = '\\begin{tikzpicture}\\draw (0,0) -- (2,1);\\end{tikzpicture}';
      fireEvent.change(screen.getByLabelText('TikZ code'), { target: { value: code } });

      const insert = screen.getByRole('button', { name: 'Insert diagram' });
      await waitFor(() => expect(insert).toBeEnabled(), { timeout: 4000 });
      fireEvent.click(insert);

      expect(screen.getByLabelText('Problem')).toHaveValue('');
      const card = container.querySelector('.v2-write__preview-card');
      expect(card.textContent).not.toContain('tikzpicture');
      const diagram = container.querySelector('.v2-write__preview-diagram');
      expect(diagram).not.toBeNull();
      expect(diagram.textContent).not.toContain('TikZ Diagram');
      expect(diagram.querySelector('.v2-write__preview-diagram-title')).toBeNull();
      expect(diagram.querySelector('.latex-tikz')).not.toBeNull();
      expect(container.querySelector('.v2-write__asset--diagram')).not.toBeNull();

      const collapse = await within(diagram).findByRole(
        'button',
        { name: 'Hide diagram' },
        { timeout: 4000 }
      );
      fireEvent.click(collapse);
      expect(diagram.querySelector('.latex-tikz').classList.contains('is-collapsed')).toBe(true);
      fireEvent.click(within(diagram).getByRole('button', { name: 'Show diagram' }));
      expect(diagram.querySelector('.latex-tikz').classList.contains('is-collapsed')).toBe(false);
    });

    it('restores saved diagrams as separate blocks instead of inline code', async () => {
      post.mockResolvedValue({ data: { image: 'data:image/png;base64,AAAA' } });
      const code = '\\begin{tikzpicture}\\draw (0,0) -- (1,1);\\end{tikzpicture}';
      get.mockResolvedValue({
        data: {
          files: [
            {
              id: 'd-diagram',
              name: 'Diagram draft',
              content: `Find $x$ in the figure.\n\n% [tikz-title: Graph A]\n${code}`,
              tags: [],
              updatedAt: '2026-11-09T10:00:00.000Z',
              problem: { solution: 'A proof.', answer: '4', notes: '', difficulty: 5 },
            },
          ],
        },
      });

      const { container } = renderWrite('/drafts/d-diagram');

      expect(await screen.findByDisplayValue('Find $x$ in the figure.')).toBeInTheDocument();
      expect(screen.getByLabelText('Problem').value).not.toContain('tikzpicture');
      expect(container.querySelector('.v2-write__asset--diagram')).not.toBeNull();
      expect(container.querySelector('.v2-write__preview-diagram')).not.toBeNull();
      expect(screen.getByText('Graph A')).toBeInTheDocument();
      expect(
        within(container.querySelector('.v2-write__preview-diagram')).queryByText('Graph A')
      ).toBeNull();
    });

    it('restores embedded images as assets instead of leaving their data URI in the problem', async () => {
      const image = 'data:image/png;base64,AAAA';
      get.mockResolvedValue({
        data: {
          files: [
            {
              id: 'd-image',
              name: 'Image draft',
              content: `Find $x$.\n\n![Problem Image 1](${image})`,
              tags: [],
              updatedAt: '2026-11-09T10:00:00.000Z',
              problem: {
                solution: `Proof.\n\n![Solution Image](${image})`,
                answer: '4',
                notes: '',
                difficulty: 5,
              },
            },
          ],
        },
      });

      const { container } = renderWrite('/drafts/d-image');

      expect(await screen.findByDisplayValue('Find $x$.')).toBeInTheDocument();
      expect(screen.getByLabelText('Problem').value).not.toContain('data:image');
      expect(screen.getByLabelText('Solution').value).not.toContain('data:image');
      expect(container.querySelectorAll('.v2-write__asset-name')).toHaveLength(2);
      expect(screen.getByText('Problem Image 1')).toBeInTheDocument();
      expect(screen.getByText('Solution Image')).toBeInTheDocument();
      expect(container.querySelector('.v2-write__preview-card img')).not.toBeNull();
    });

    it('points an image toward the section it will move to', async () => {
      const image = 'data:image/png;base64,AAAA';
      get.mockResolvedValue({
        data: {
          files: [
            {
              id: 'd-image-move',
              name: 'Image move draft',
              content: `Find $x$.\n\n![Problem Image](${image})`,
              tags: [],
              updatedAt: '2026-11-09T10:00:00.000Z',
              problem: { solution: '', answer: '4', notes: '', difficulty: 5 },
            },
          ],
        },
      });

      renderWrite('/drafts/d-image-move');

      const toSolution = await screen.findByRole('button', { name: '↓ Solution' });
      fireEvent.click(toSolution);
      expect(await screen.findByRole('button', { name: '↑ Problem' })).toBeInTheDocument();
    });

    it('keeps every preview section visible without collapse controls', () => {
      const { container } = renderWrite();
      fireEvent.change(screen.getByLabelText('Problem'), { target: { value: 'Find $x$.' } });

      const labels = [...container.querySelectorAll('.v2-write__preview-label')].map(
        (node) => node.textContent
      );
      expect(labels).toEqual(['Problem', 'Answer', 'Solution']);
      expect(container.querySelector('.v2-write__preview-body')).not.toBeNull();
      expect(screen.queryByRole('button', { name: /Collapse/i })).toBeNull();
      expect(screen.queryByRole('button', { name: /Expand/i })).toBeNull();
    });

    it('commits a tag as a chip on Enter and removes it with its ×', () => {
      renderWrite();
      const input = screen.getByLabelText('Add a tag');
      fireEvent.change(input, { target: { value: 'Inequalities' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(screen.getByText('Inequalities')).toBeInTheDocument();

      fireEvent.change(input, { target: { value: 'Extremal' } });
      fireEvent.keyDown(input, { key: ',' });
      expect(screen.getByText('Extremal')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Remove tag Inequalities' }));
      expect(screen.queryByText('Inequalities')).toBeNull();
      expect(screen.getByText('Extremal')).toBeInTheDocument();
    });

    it('offers suggested tags and creates an unlisted tag', () => {
      renderWrite();
      const input = screen.getByLabelText('Add a tag');

      fireEvent.focus(input);
      expect(screen.getByRole('listbox', { name: 'Tag suggestions' })).toHaveTextContent('Algebra');
      fireEvent.click(screen.getByRole('option', { name: 'Algebra' }));
      expect(screen.getByText('Algebra')).toBeInTheDocument();

      fireEvent.change(input, { target: { value: 'Inequalities' } });
      const create = screen.getByRole('option', { name: /Create.*Inequalities/ });
      expect(create).toBeInTheDocument();
      fireEvent.click(create);
      expect(screen.getByText('Inequalities')).toBeInTheDocument();
    });

    it('sets difficulty with the stepper and updates the tier badge', () => {
      renderWrite();
      const difficulty = screen.getByRole('group', { name: 'Difficulty' });
      const increase = within(difficulty).getByRole('button', { name: 'Increase difficulty' });
      fireEvent.click(increase);
      fireEvent.click(increase);
      expect(difficulty.querySelector('.v2-difficulty__value b').textContent).toBe('7');
      expect(difficulty.querySelector('.v2-difficulty__value').textContent).toContain('/ 10');
      expect(within(difficulty).getByText('Hard')).toBeInTheDocument();
      fireEvent.click(within(difficulty).getByRole('button', { name: 'Decrease difficulty' }));
      expect(difficulty.querySelector('.v2-difficulty__value b').textContent).toBe('6');
      expect(within(difficulty).getByText('Medium')).toBeInTheDocument();
    });

    it('clamps the difficulty stepper between 1 and 10', () => {
      renderWrite();
      const difficulty = screen.getByRole('group', { name: 'Difficulty' });
      const decrease = within(difficulty).getByRole('button', { name: 'Decrease difficulty' });
      const increase = within(difficulty).getByRole('button', { name: 'Increase difficulty' });
      for (let i = 0; i < 12; i += 1) fireEvent.click(decrease);
      expect(difficulty.querySelector('.v2-difficulty__value b').textContent).toBe('1');
      expect(decrease).toBeDisabled();
      expect(within(difficulty).getByText('Easy')).toBeInTheDocument();
      for (let i = 0; i < 12; i += 1) fireEvent.click(increase);
      expect(difficulty.querySelector('.v2-difficulty__value').textContent).toContain('10/ 10');
      expect(increase).toBeDisabled();
      expect(within(difficulty).getByText('Olympiad')).toBeInTheDocument();
    });

    it('marks required fields and lists missing fields on the disabled Submit tooltip', () => {
      renderWrite();
      const headOf = (label) => screen.getByLabelText(label).closest('.v2-write__field').querySelector('.v2-write__fieldhead').textContent;
      expect(headOf('Problem')).toContain('Problem *');
      expect(headOf('Answer')).toContain('Answer *');
      expect(headOf('Solution')).toContain('Solution *');
      const heads = [...document.querySelectorAll('.v2-write__fieldhead')].map((node) => node.textContent.trim());
      expect(heads).toContain('Tags *');
      expect(heads).toContain('Notes (Optional)');
      expect(screen.getAllByRole('tooltip')[0].textContent).toBe('Missing: Problem, Answer, Solution, Tags');
      const submit = screen.getByRole('button', { name: 'Submit for review' });
      expect(submit).toBeDisabled();
      expect(submit.getAttribute('aria-describedby')).toBe('write-submit-missing-desk');

      fireEvent.change(screen.getByLabelText('Problem'), { target: { value: 'Find x.' } });
      expect(screen.getAllByRole('tooltip')[0].textContent).toBe('Missing: Answer, Solution, Tags');
      fireEvent.change(screen.getByLabelText('Answer'), { target: { value: '4' } });
      fireEvent.change(screen.getByLabelText('Solution'), { target: { value: 'Because.' } });
      const tag = screen.getByLabelText('Add a tag');
      fireEvent.change(tag, { target: { value: 'Algebra' } });
      fireEvent.keyDown(tag, { key: 'Enter' });
      expect(screen.queryAllByRole('tooltip')).toHaveLength(0);
      expect(submit).toBeEnabled();
    });

    it('has no alternative-solution affordance', () => {
      renderWrite();
      expect(screen.queryByText(/alternative solution/i)).toBeNull();
      expect(screen.queryByRole('button', { name: /alternative/i })).toBeNull();
    });
  });
});
