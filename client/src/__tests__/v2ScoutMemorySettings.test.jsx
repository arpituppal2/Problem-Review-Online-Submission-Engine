// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));
vi.mock('../utils/api.js', () => ({ default: api }));

import ScoutMemorySettings from '../v2/scout/ScoutMemorySettings.jsx';

afterEach(cleanup);

const payload = (overrides = {}) => ({
  data: {
    instructionsMax: 2000,
    settings: {
      instructions: 'Keep it short.',
      memoryEnabled: true,
      retentionDays: 30,
      // Legacy stored values must not bring either removed control back.
      responseStyle: 'detailed',
      pageContext: false,
    },
    memories: [
      { id: 'mem-1', kind: 'about', key: 'team', value: 'I write combinatorics for a university team.' },
    ],
    ...overrides,
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue(payload());
  api.put.mockImplementation(async (_url, patch) => ({
    data: { settings: { ...payload().data.settings, ...patch } },
  }));
  api.post.mockImplementation(async (_url, body) => ({
    data: {
      success: true,
      memory: { id: 'mem-new', kind: body.kind, key: body.key, value: body.value },
    },
  }));
  api.patch.mockImplementation(async (_url, body) => ({
    data: {
      success: true,
      memory: { id: 'mem-1', kind: 'about', key: 'team', value: body.value },
    },
  }));
  api.delete.mockResolvedValue({ data: { ok: true } });
});

describe('Settings → Scout memory panel', () => {
  it('keeps instructions and notes without reply-style or page-context controls', async () => {
    render(<ScoutMemorySettings />);
    expect(await screen.findByDisplayValue('Keep it short.')).toBeTruthy();
    expect(screen.getByText('I write combinatorics for a university team.')).toBeTruthy();
    expect(screen.getByText('Custom instructions')).toBeTruthy();
    expect(screen.getByText('Memory')).toBeTruthy();

    expect(screen.queryByText('Reply style')).toBeNull();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByText('Detailed')).toBeNull();
    expect(screen.queryByText('Page context')).toBeNull();
    expect(screen.queryByText('Always on')).toBeNull();
    expect(screen.queryByText(/cannot be turned off/i)).toBeNull();
    expect(
      screen.queryByText(/How Scout should write for you/i)
    ).toBeNull();
    expect(
      screen.queryByText(/Scout can use notes you accept for tone/i)
    ).toBeNull();
    expect(
      screen.queryByText(/Accept a memory card on Scout/i)
    ).toBeNull();
  });

  it('saves the custom instructions and can reset them', async () => {
    render(<ScoutMemorySettings />);
    const box = await screen.findByLabelText('Instructions');
    fireEvent.change(box, { target: { value: 'One sentence, no headings.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save instructions' }));
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/ai/scout/settings', {
        instructions: 'One sentence, no headings.',
      })
    );

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/ai/scout/settings', { instructions: '' })
    );
    expect(
      api.put.mock.calls.some(([, body]) => 'responseStyle' in body || 'pageContext' in body)
    ).toBe(false);
  });

  it('revokes a note the member no longer wants', async () => {
    render(<ScoutMemorySettings />);
    const remove = await screen.findByRole('button', { name: 'Delete note team' });
    fireEvent.click(remove);
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/ai/scout/memories/mem-1'));
    await waitFor(() => expect(screen.queryByText(/I write combinatorics/)).toBeNull());
    expect(screen.getByText('No notes yet.')).toBeTruthy();
  });

  it('shows no note limit and lets the member add a note', async () => {
    render(<ScoutMemorySettings />);
    expect(await screen.findByText('I write combinatorics for a university team.')).toBeTruthy();
    expect(screen.queryByText(/of 25/i)).toBeNull();
    expect(screen.queryByText(/25 notes/i)).toBeNull();
    expect(screen.getAllByText('1 note').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    fireEvent.change(screen.getByLabelText('New note'), {
      target: { value: 'I prefer concise hints.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/ai/scout/memories', {
        kind: 'about',
        key: expect.stringMatching(/^i-prefer-concise-hints-[a-z0-9]+$/),
        value: 'I prefer concise hints.',
      })
    );
    expect(await screen.findByText('I prefer concise hints.')).toBeTruthy();
  });

  it('edits a note and toggles memory', async () => {
    render(<ScoutMemorySettings />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit note team' }));
    fireEvent.change(screen.getByLabelText('Edit note team'), {
      target: { value: 'I write algebra for a university team.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith('/ai/scout/memories/mem-1', {
        value: 'I write algebra for a university team.',
      })
    );
    expect(await screen.findByText('I write algebra for a university team.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Memory' }));
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/ai/scout/settings', { memoryEnabled: false })
    );
  });

  it('confirms before clearing every note', async () => {
    render(<ScoutMemorySettings />);
    fireEvent.click(await screen.findByRole('button', { name: 'Clear all' }));
    expect(screen.getByRole('group', { name: 'Confirm clear all notes' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove all' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/ai/scout/memories/mem-1'));
    expect(await screen.findByText('No notes yet.')).toBeTruthy();
  });

  it('gives notes with the same opening words different keys', async () => {
    render(<ScoutMemorySettings />);
    await screen.findByText('I write combinatorics for a university team.');
    const addNote = async (text) => {
      fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
      fireEvent.change(screen.getByLabelText('New note'), { target: { value: text } });
      fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    };
    await addNote('I prefer concise hints for algebra.');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByLabelText('New note')).toBeNull());
    await addNote('I prefer concise hints for geometry.');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    const keys = api.post.mock.calls.map(([, body]) => body.key);
    expect(new Set(keys).size).toBe(2);
  });

  it('shows a load error instead of an empty list when the read fails', async () => {
    api.get.mockRejectedValueOnce(new Error('offline'));
    render(<ScoutMemorySettings />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Could not load your Scout settings. Try again in a moment.');
    expect(screen.queryByText('No notes yet.')).toBeNull();
  });
});
