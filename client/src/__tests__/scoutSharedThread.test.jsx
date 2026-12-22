// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';

expect.extend(jestDomMatchers);
afterEach(cleanup);

const { post } = vi.hoisted(() => ({
  post: vi.fn(() => Promise.resolve({ data: {} })),
}));
vi.mock('../utils/api.js', () => ({
  default: { get: vi.fn(), patch: vi.fn(), post },
  getApiErrorMessage: (err, fallback) => fallback,
}));

import Dock from '../v2/scout/Dock.jsx';

function LocationProbe() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <div data-testid="location">{`${location.pathname}${location.search}`}</div>
      <button type="button" onClick={() => navigate('/inventory')}>
        Go inventory
      </button>
    </>
  );
}

function renderDock(path = '/inventory') {
  const onClose = vi.fn();
  const view = render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              <Dock open onClose={onClose} />
              <LocationProbe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>
  );
  return { onClose, ...view };
}

async function ask(text) {
  const input = screen.getByRole('textbox', { name: 'Ask Scout' });
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: 'Enter' });
}

beforeEach(() => {
  vi.clearAllMocks();
  post.mockResolvedValue({ data: {} });
});

describe('Scout dock and page share one saved conversation', () => {
  it('continues the thread returned by the dock and opens it on /scout', async () => {
    post
      .mockResolvedValueOnce({
        data: { reply: 'First answer.', threadId: 'thread-1', turnId: 'turn-1' },
      })
      .mockResolvedValueOnce({
        data: { reply: 'Second answer.', threadId: 'thread-1', turnId: 'turn-2' },
      });
    renderDock();

    await ask('First question');
    expect(await screen.findByText('First answer.')).toBeInTheDocument();
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenLastCalledWith(
      '/ai/scout',
      expect.objectContaining({ message: 'First question' })
    );
    expect(post.mock.calls[0][1].threadId).toBeUndefined();

    await ask('Second question');
    expect(await screen.findByText('Second answer.')).toBeInTheDocument();
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post).toHaveBeenLastCalledWith(
      '/ai/scout',
      expect.objectContaining({ message: 'Second question', threadId: 'thread-1' })
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open in Scout' }));
    expect(screen.getByTestId('location').textContent).toBe('/scout?thread=thread-1');
  });

  it('keeps the open dock thread across route changes and sends the new page context', async () => {
    post.mockResolvedValueOnce({ data: { reply: 'Problem answer.', threadId: 'thread-2' } });
    renderDock('/problem/p1');

    await ask('What is this?');
    expect(await screen.findByText('Problem answer.')).toBeInTheDocument();

    post.mockResolvedValueOnce({ data: { reply: 'Inventory answer.', threadId: 'thread-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Go inventory' }));
    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toBe('/inventory')
    );
    await ask('What is here?');
    expect(await screen.findByText('Inventory answer.')).toBeInTheDocument();
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post.mock.calls[1][1].threadId).toBe('thread-2');
    expect(post.mock.calls[1][1].context?.page).toBe('/inventory');
  });
});
