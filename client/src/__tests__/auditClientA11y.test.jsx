// @vitest-environment jsdom
import React from 'react';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

expect.extend(jestDomMatchers);

const api = vi.hoisted(() => ({ get: vi.fn() }));
const authState = vi.hoisted(() => ({ user: { id: 'user-a' } }));

vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({ user: authState.user }),
}));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <span>{latex}</span>,
}));

import RevealAnswerSolution, { clearMyFeedbackCache } from '../components/RevealAnswerSolution.jsx';

const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), 'utf8');

beforeEach(() => {
  vi.clearAllMocks();
  authState.user = { id: 'user-a' };
  clearMyFeedbackCache();
});

afterEach(cleanup);

describe('RevealAnswerSolution cache isolation', () => {
  it('keys the feedback cache by user id so a new user fetches their own history', async () => {
    api.get.mockResolvedValueOnce({ data: [{ problemId: 'p1' }] });
    const { unmount } = render(
      <RevealAnswerSolution
        answer="42"
        solution="Because"
        problem={{ id: 'p1', authorId: 'other' }}
      />
    );
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: /Show Expected Response/i }));
    expect(screen.queryByText(/have not yet solved/i)).toBeNull();
    unmount();

    authState.user = { id: 'user-b' };
    api.get.mockResolvedValueOnce({ data: [] });
    render(
      <RevealAnswerSolution
        answer="42"
        solution="Because"
        problem={{ id: 'p1', authorId: 'other' }}
      />
    );
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: /Show Expected Response/i }));
    expect(await screen.findByText(/have not yet solved/i)).toBeTruthy();
  });

  it('clears the cache on an auth change event', async () => {
    api.get.mockResolvedValue({ data: [] });
    const first = render(
      <RevealAnswerSolution answer="42" solution="Because" problem={{ id: 'p1' }} />
    );
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
    first.unmount();
    window.dispatchEvent(new Event('prose:auth-changed'));
    render(<RevealAnswerSolution answer="42" solution="Because" problem={{ id: 'p1' }} />);
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  });
});

describe('client accessibility CSS guards', () => {
  it('uses the on-accent token for Settings primary buttons', () => {
    const css = read('../v2/pages/Settings.css');
    expect(css).toMatch(/\.v2-set-btn\.primary\s*\{[^}]*color:\s*var\(--on-accent\)/s);
    expect(css).not.toMatch(/\.v2-set-btn\.primary\s*\{[^}]*color:\s*#fff/s);
  });

  it('gives search group headers and controls focus and touch targets', () => {
    const css = read('../v2/styles/shell.css');
    expect(css).toMatch(/button\.v2-search__gt:focus-visible/);
    expect(css).toMatch(/\.v2-search__filter:focus-visible/);
    expect(css).toMatch(/@media \(pointer: coarse\)[\s\S]*?\.v2-search__filterbtn[\s\S]*?min-width:\s*44px/s);
    expect(css).toMatch(/@media \(pointer: coarse\)[\s\S]*?button\.v2-search__gt[\s\S]*?min-height:\s*44px/s);
  });
});
