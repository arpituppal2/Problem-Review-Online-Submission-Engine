// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  post: vi.fn(),
}));

vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../components/latex/LatexEditor.jsx', () => ({
  default: ({ value, onChange, label, readOnly }) => (
    <textarea
      aria-label={label}
      value={value}
      readOnly={readOnly}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <div data-testid="draft-preview">{latex}</div>,
}));

import Drafts from '../v2/pages/Drafts.jsx';

const SHARED_SEED = {
  sharedFiles: [
    {
      id: 'shared-1',
      name: 'Power Round outline',
      content: '% Shared outline\nDraft the scoring split before Friday.',
      tags: ['Algebra'],
      updatedAt: '2026-11-09T10:00:00.000Z',
      sharedAt: '2026-11-09T11:00:00.000Z',
      ownerId: 'u2',
      sharedBy: { id: 'u2', name: 'Mira Committee', initials: 'MC' },
    },
  ],
};

const SEED = {
  files: [
    {
      id: 'd1',
      name: 'Inradius of AIB',
      content: '% Inradius\\nLet $I$ be the incenter of $\\triangle ABC$.',
      tags: ['Geometry', 'To revisit'],
      updatedAt: '2026-11-08T10:00:00.000Z',
    },
    {
      id: 'd2',
      name: 'Frog jumps',
      content: '% Frog jumps\\nCount the paths from 0 to 12.',
      tags: ['Combinatorics'],
      updatedAt: '2026-11-07T10:00:00.000Z',
    },
    {
      id: 'd3',
      name: 'Bash this sum',
      content: '% Bash this sum\\nEvaluate the sum without calculus.',
      tags: ['Algebra'],
      updatedAt: '2026-11-06T10:00:00.000Z',
      problem: { solution: 'Telescope it.', answer: '1/2', notes: '', difficulty: 5 },
    },
  ],
  activeFileId: 'd1',
  updatedAt: '2026-11-08T10:00:00.000Z',
};

function show(path = '/drafts') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/drafts" element={<Drafts />} />
        <Route path="/drafts/:draftId" element={<Drafts />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue({ data: SEED });
  api.put.mockResolvedValue({ data: { success: true } });
});

describe('Drafts', () => {
  it('shows a tidy card list with personal tags', async () => {
    show('/drafts');

    expect(await screen.findByText('Inradius of AIB')).toBeTruthy();
    expect(screen.getByText('Frog jumps')).toBeTruthy();
    expect(screen.getByText('Geometry')).toBeTruthy();
    expect(screen.getByText('Combinatorics')).toBeTruthy();
    expect(screen.queryByText(/92 words/i)).toBeNull();
    expect(screen.queryByText(/Compile PDF/i)).toBeNull();
    expect(screen.queryByText('Shared with me')).toBeNull();
  });

  it('shows the shared section only when someone has shared a draft', async () => {
    api.get.mockResolvedValue({ data: { ...SEED, ...SHARED_SEED } });
    show('/drafts');

    expect(await screen.findByText('Shared with me')).toBeTruthy();
    expect(screen.getByText('Power Round outline')).toBeTruthy();
    expect(screen.getByText('Shared by Mira Committee')).toBeTruthy();
    expect(screen.getByText('Power Round outline').closest('a').getAttribute('href')).toBe('/drafts/shared-1');
  });

  it('opens a draft shared with me read-only', async () => {
    api.get.mockResolvedValue({ data: { ...SEED, ...SHARED_SEED } });
    show('/drafts/shared-1');

    const title = await screen.findByDisplayValue('Power Round outline');
    expect(title.disabled).toBe(true);
    expect(screen.getByLabelText('Draft LaTeX').readOnly).toBe(true);
    expect(screen.getByText(/Shared by Mira Committee/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Share draft' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete draft' })).toBeNull();
  });

  it('lets a recipient request access from the shared draft owner', async () => {
    api.get.mockResolvedValue({ data: { ...SEED, ...SHARED_SEED } });
    show('/drafts/shared-1');

    fireEvent.click(await screen.findByRole('button', { name: 'Request access' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/user/drafts/u2/shared-1/request-access')
    );
    expect(await screen.findByRole('button', { name: 'Request sent' })).toBeTruthy();
  });

  it('lets a shared draft recipient edit when the grant says Can edit', async () => {
    api.get.mockResolvedValue({
      data: {
        ...SEED,
        sharedFiles: [{ ...SHARED_SEED.sharedFiles[0], canEdit: true }],
      },
    });
    show('/drafts/shared-1');

    const title = await screen.findByDisplayValue('Power Round outline');
    expect(title.disabled).toBe(false);
    const editor = screen.getByLabelText('Draft LaTeX');
    expect(editor.readOnly).toBe(false);
    expect(screen.getByText(/can edit/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Request access' })).toBeNull();

    fireEvent.change(editor, { target: { value: '% Updated by the editor' } });
    await waitFor(
      () => expect(api.put).toHaveBeenCalledWith('/user/shared-drafts/u2/shared-1', expect.any(Object)),
      { timeout: 1500 },
    );
  });

  it('shares a draft with selected workspace members', async () => {
    api.get.mockImplementation((url) => {
      if (url.endsWith('/user/drafts/d1/shares')) {
        return Promise.resolve({
          data: {
            shares: [],
            candidates: [{ userId: 'u2', name: 'Mira Committee', initials: 'MC' }],
          },
        });
      }
      return Promise.resolve({ data: SEED });
    });
    show('/drafts');
    await screen.findByText('Inradius of AIB');

    fireEvent.click(screen.getByRole('button', { name: 'Share Inradius of AIB' }));
    const dialog = await screen.findByRole('dialog', { name: /Share “Inradius of AIB”/ });
    const access = within(dialog).getByLabelText('Access for Mira Committee');
    // Every teammate starts with an explicit access menu, not a checkbox that
    // has to be found before a role can be chosen.
    expect(access.value).toBe('none');
    fireEvent.change(access, { target: { value: 'edit' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save sharing' }));

    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/user/drafts/d1/shares', {
        recipientIds: ['u2'],
        editorIds: ['u2'],
      })
    );
  });

  it('separates scratchpad notes from problem drafts', async () => {
    show('/drafts');
    await screen.findByText('Inradius of AIB');

    expect(screen.getAllByText('Scratchpad')).toHaveLength(2);
    expect(screen.getByText('Problem draft')).toBeTruthy();
    expect(screen.getByText('Bash this sum').closest('a').getAttribute('href')).toBe('/drafts/d3');
    expect(screen.getByText('Inradius of AIB').closest('a').getAttribute('href')).toBe('/drafts/d1');
  });

  it('keeps a problem draft in Drafts with save and move actions', async () => {
    const { container } = show('/drafts/d3');

    expect(await screen.findByDisplayValue(/Bash this sum/)).toBeTruthy();
    const crumb = container.querySelector('.v2-crumb');
    expect(crumb).not.toBeNull();
    expect(crumb.querySelector('a').getAttribute('href')).toBe('/drafts');
    expect(crumb.textContent).toContain('Problem draft');
    expect(crumb.textContent).toContain('Private');
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Move to Problem' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add to Drafts' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Submit for review/i })).toBeNull();
  });

  it('opens a scratchpad draft without a convert-to-problem action', async () => {
    show('/drafts/d1');

    expect(await screen.findByDisplayValue('Inradius of AIB')).toBeTruthy();
    expect(screen.queryByText(/Turn into problem/i)).toBeNull();
  });

  it('leaves the editor immediately even when the autosave is slow', async () => {
    api.put.mockReturnValue(new Promise(() => {}));
    show('/drafts/d1');
    expect(await screen.findByDisplayValue('Inradius of AIB')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Draft LaTeX'), {
      target: { value: 'An updated draft line' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Back to drafts' }));

    expect(await screen.findByText('Frog jumps')).toBeTruthy();
  });

  it('filters drafts by title, content, and tag', async () => {
    show('/drafts');
    await screen.findByText('Inradius of AIB');

    fireEvent.change(screen.getByLabelText('Search drafts'), { target: { value: 'combinatorics' } });
    expect(screen.queryByText('Inradius of AIB')).toBeNull();
    expect(screen.getByText('Frog jumps')).toBeTruthy();
  });

  it('offers scratchpad and structured problem draft choices', async () => {
    show('/drafts');
    await screen.findByText('Inradius of AIB');

    fireEvent.click(screen.getByRole('button', { name: /new draft/i }));

    expect(screen.getByRole('menu', { name: 'New draft type' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /scratchpad/i })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /problem draft/i })).toBeTruthy();
  });

  it('creates a scratchpad draft and opens its editor', async () => {
    show('/drafts');
    await screen.findByText('Inradius of AIB');

    fireEvent.click(screen.getByRole('button', { name: /new draft/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /scratchpad/i }));

    expect(await screen.findByDisplayValue('Untitled draft')).toBeTruthy();
    await waitFor(() => expect(api.put).toHaveBeenCalled());
    const payload = api.put.mock.calls.at(-1)[1];
    expect(payload.files[0].name).toBe('Untitled draft');
    expect(payload.files[0].problem).toBeNull();
  });

  it('opens the new draft only after its first save lands', async () => {
    let finishSave;
    api.put.mockReturnValue(new Promise((resolve) => { finishSave = resolve; }));
    show('/drafts');
    await screen.findByText('Inradius of AIB');

    fireEvent.click(screen.getByRole('button', { name: /new draft/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /scratchpad/i }));

    await waitFor(() => expect(api.put).toHaveBeenCalled());
    expect(screen.queryByDisplayValue('Untitled draft')).toBeNull();
    expect(screen.getByRole('button', { name: /creating/i })).toBeTruthy();

    finishSave({ data: { success: true } });
    expect(await screen.findByDisplayValue('Untitled draft')).toBeTruthy();
  });

  it('creates a structured problem draft from the picker', async () => {
    show('/drafts');
    await screen.findByText('Inradius of AIB');

    fireEvent.click(screen.getByRole('button', { name: /new draft/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /problem draft/i }));

    await waitFor(() => expect(api.put).toHaveBeenCalled());
    const payload = api.put.mock.calls.at(-1)[1];
    expect(payload.files[0].name).toBe('Untitled problem');
    expect(payload.files[0].problem).toEqual({
      solution: '',
      answer: '',
      notes: '',
      difficulty: 5,
    });
  });

  it('saves a personal tag from the editor', async () => {
    show('/drafts/d1');

    expect(await screen.findByDisplayValue('Inradius of AIB')).toBeTruthy();
    const tagInput = screen.getByLabelText('Add a tag');
    fireEvent.change(tagInput, { target: { value: 'Olympiad' } });
    fireEvent.keyDown(tagInput, { key: 'Enter' });

    await waitFor(() => expect(api.put).toHaveBeenCalled());
    const payload = api.put.mock.calls.at(-1)[1];
    expect(payload.files.find((file) => file.id === 'd1').tags).toContain('Olympiad');
  });

  it('drags the divider to resize raw LaTeX and preview', async () => {
    const { container } = show('/drafts/d1');
    await screen.findByDisplayValue('Inradius of AIB');

    const panes = container.querySelector('.v2-draft-panes');
    const divider = screen.getByRole('separator', { name: 'Resize raw LaTeX and preview' });
    panes.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1000,
      bottom: 600,
      width: 1000,
      height: 600,
      toJSON: () => {},
    });

    fireEvent.pointerDown(divider, { button: 0, clientX: 500 });
    fireEvent.pointerMove(window, { clientX: 720 });
    await waitFor(() => expect(divider.style.left).toBe('72%'));
    fireEvent.pointerUp(window);

    expect(divider.getAttribute('aria-valuenow')).toBe('72');
    expect(localStorage.getItem('prose:drafts_split')).toBe('72');
  });

  it('switches between source and preview without losing the draft', async () => {
    show('/drafts/d1');
    await screen.findByDisplayValue('Inradius of AIB');

    fireEvent.click(screen.getByRole('tab', { name: 'Preview' }));
    expect(screen.getByTestId('draft-preview').textContent).toContain('incenter');
    expect(screen.getByDisplayValue('Inradius of AIB')).toBeTruthy();
  });

  it('offers a History view and persists saved versions for a scratchpad draft', async () => {
    show('/drafts/d1');
    await screen.findByDisplayValue('Inradius of AIB');

    fireEvent.click(screen.getByRole('button', { name: 'Draft history' }));
    const dialog = await screen.findByRole('dialog', { name: 'Draft history' });
    expect(dialog.textContent).toContain('incenter');
    expect(within(dialog).getByRole('button', { name: /Version 1/i })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close draft history' }));

    fireEvent.click(screen.getByRole('tab', { name: 'History' }));
    expect(screen.getByRole('tabpanel', { name: 'Draft history' }).textContent).toContain('incenter');

    fireEvent.click(screen.getByRole('tab', { name: 'Write' }));
    fireEvent.change(screen.getByLabelText('Draft LaTeX'), {
      target: { value: '% Inradius\\nLet $I$ be the incenter and $r$ the inradius.' },
    });
    await waitFor(() => expect(api.put).toHaveBeenCalled());
    const payload = api.put.mock.calls.at(-1)[1];
    const saved = payload.files.find((file) => file.id === 'd1');
    expect(saved.history.length).toBeGreaterThanOrEqual(2);
    expect(saved.history[0].content).toContain('the inradius');
    expect(saved.history.some((entry) => entry.content.includes('incenter of'))).toBe(true);

    fireEvent.click(screen.getByRole('tab', { name: 'History' }));
    expect(within(screen.getByRole('tabpanel', { name: 'Draft history' })).getAllByRole('button', { name: /Version/i }).length).toBeGreaterThanOrEqual(2);
  });
});
