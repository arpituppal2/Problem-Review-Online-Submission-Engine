// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

expect.extend(jestDomMatchers);

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../utils/api.js', () => ({ default: { get, post } }));

import Home from '../v2/pages/Home.jsx';

afterEach(cleanup);

const COCKPIT = {
  attention: { assembling: [] },
  needsReview: [],
  reviewQueue: [],
  myProblems: [],
  recentActivity: [],
  strip: {},
};

const DAILY_BRIEF = {
  generatedAt: new Date().toISOString(),
  greeting: "Hey Ada, here's what today has in store",
  sections: [
    {
      id: 'top-of-mind',
      label: 'Top of mind',
      items: [
        {
          id: 'feedback-f1',
          title: 'Open feedback on P-1042',
          detail: 'Check the edge case for n = 1.',
          to: '/problem/p1',
        },
      ],
    },
    {
      id: 'fyi',
      label: 'FYI',
      items: [
        {
          id: 'problem-checks',
          title: 'Scout checked 2 active problems',
          detail: '2 need an answer or solution.',
          to: '/inventory',
        },
      ],
    },
  ],
};

function memoryStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: memoryStorage(),
  });
  get.mockImplementation((url) => {
    if (url === '/stats/cockpit') return Promise.resolve({ data: COCKPIT });
    if (url === '/user/scratchpad') return Promise.resolve({ data: { files: [] } });
    return Promise.reject(new Error(`Unexpected URL: ${url}`));
  });
});

function renderHome() {
  return render(
    <MemoryRouter>
      <Home firstName="Ada" user={{ id: 'u1', name: 'Ada One' }} />
    </MemoryRouter>,
  );
}

describe('Daily Brief on Home', () => {
  it('shows the waiting brief above the queues with links and a Settings path', async () => {
    get.mockImplementation((url) => {
      if (url === '/stats/cockpit') return Promise.resolve({ data: { ...COCKPIT, dailyBrief: DAILY_BRIEF } });
      if (url === '/user/scratchpad') return Promise.resolve({ data: { files: [] } });
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });

    const { container } = renderHome();
    expect(
      await screen.findByRole('heading', {
        name: "Hey Ada, here's what today has in store",
      }),
    ).toBeTruthy();
    expect(screen.getByText('Daily Brief')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Top of mind' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'FYI' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Open feedback on P-1042/ })).toHaveAttribute(
      'href',
      '/problem/p1',
    );
    expect(screen.getByRole('link', { name: /Scout checked 2 active problems/ })).toHaveAttribute(
      'href',
      '/inventory',
    );
    expect(screen.getByRole('link', { name: 'Customize your brief' })).toHaveAttribute(
      'href',
      '/settings?section=Scout',
    );
    expect(screen.getByText(/Regenerated within every 24 hours\. No notifications\./)).toBeTruthy();
    expect(container.querySelector('.v2-brief')).toBeTruthy();
    expect(screen.queryByText(/notification sent/i)).toBeNull();
  });

  it('renders no brief card when the cockpit has none and Daily Brief is off', async () => {
    const { container } = renderHome();
    await screen.findByRole('link', { name: 'Needs your review, 0' });
    expect(container.querySelector('.v2-brief')).toBeNull();
  });

  it('shows the waiting note and Generate now when Daily Brief is on with no brief', async () => {
    get.mockImplementation((url) => {
      if (url === '/stats/cockpit') {
        return Promise.resolve({
          data: { ...COCKPIT, dailyBrief: null, dailyBriefEnabled: true },
        });
      }
      if (url === '/user/scratchpad') return Promise.resolve({ data: { files: [] } });
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
    post.mockResolvedValue({ data: { ok: true, brief: DAILY_BRIEF } });

    renderHome();
    expect(
      await screen.findByRole('heading', { name: "Your Daily Brief isn't ready yet" }),
    ).toBeTruthy();
    expect(
      screen.getByText(/It may take several minutes to generate\. This is expected\./),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Generate now' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/user/daily-brief/regenerate',
        {},
        expect.objectContaining({ timeout: 120000 }),
      ),
    );
    expect(
      await screen.findByRole('heading', { name: /Hey Ada, here's what today has in store/ }),
    ).toBeTruthy();
  });

  it('regenerates a waiting brief from the button at the bottom', async () => {
    const freshBrief = {
      ...DAILY_BRIEF,
      greeting: 'Fresh brief for Ada',
    };
    get.mockImplementation((url) => {
      if (url === '/stats/cockpit') {
        return Promise.resolve({
          data: { ...COCKPIT, dailyBrief: DAILY_BRIEF, dailyBriefEnabled: true },
        });
      }
      if (url === '/user/scratchpad') return Promise.resolve({ data: { files: [] } });
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
    post.mockResolvedValue({ data: { ok: true, brief: freshBrief } });

    renderHome();
    await screen.findByRole('heading', { name: /Hey Ada, here's what today has in store/ });
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/user/daily-brief/regenerate',
        {},
        expect.objectContaining({ timeout: 120000 }),
      ),
    );
    expect(
      await screen.findByRole('heading', { name: 'Fresh brief for Ada' }),
    ).toBeTruthy();
  });

  it('chats with the brief through Scout turns and keeps the thread id', async () => {
    get.mockImplementation((url) => {
      if (url === '/stats/cockpit') {
        return Promise.resolve({
          data: { ...COCKPIT, dailyBrief: DAILY_BRIEF, dailyBriefEnabled: true },
        });
      }
      if (url === '/user/scratchpad') return Promise.resolve({ data: { files: [] } });
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
    post
      .mockResolvedValueOnce({ data: { reply: 'Fix P-1042 first.', threadId: 't-1' } })
      .mockResolvedValueOnce({ data: { reply: 'Then add the missing proof.', threadId: 't-1' } });

    renderHome();
    await screen.findByRole('heading', { name: /Hey Ada, here's what today has in store/ });
    expect(screen.getByRole('heading', { name: 'Chat with your brief' })).toBeTruthy();

    const input = screen.getByLabelText('Ask Scout about your brief');
    fireEvent.change(input, { target: { value: 'What should I fix first?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/ai/scout/turns',
        {
          message: 'What should I fix first?',
          context: { page: '/', dailyBrief: true },
        },
        expect.objectContaining({ timeout: 120000 }),
      ),
    );
    expect(await screen.findByText('Fix P-1042 first.')).toBeTruthy();

    fireEvent.change(input, { target: { value: 'And then?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await waitFor(() =>
      expect(post).toHaveBeenLastCalledWith(
        '/ai/scout/turns',
        {
          message: 'And then?',
          context: { page: '/', dailyBrief: true },
          threadId: 't-1',
        },
        expect.objectContaining({ timeout: 120000 }),
      ),
    );
    expect(await screen.findByText('Then add the missing proof.')).toBeTruthy();
  });

  it('rejects a non-internal destination from brief data', async () => {
    get.mockImplementation((url) => {
      if (url === '/stats/cockpit') {
        return Promise.resolve({
          data: {
            ...COCKPIT,
            dailyBrief: {
              generatedAt: new Date().toISOString(),
              greeting: 'Brief',
              sections: [
                {
                  id: 'fyi',
                  label: 'FYI',
                  items: [{ id: 'x', title: 'Unsafe link', detail: 'x', to: 'https://evil.example' }],
                },
              ],
            },
          },
        });
      }
      if (url === '/user/scratchpad') return Promise.resolve({ data: { files: [] } });
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });

    renderHome();
    expect(await screen.findByText('Unsafe link')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Unsafe link/ })).toBeNull();
  });

  it('shows an audit finding with Explain more, Go to problem, and Dismiss actions', async () => {
    const findingBrief = {
      ...DAILY_BRIEF,
      sections: [
        {
          id: 'scout-errors',
          label: 'I believe I found an error on the following problems:',
          items: [
            {
              id: 'scout-finding-f1',
              findingId: 'f1',
              title: '[P-0202]:',
              detail: 'The stated answer should be 2.',
              more: 'Subtracting 1 from both sides gives x = 2, not 3.',
              to: '/problem/p-audit',
            },
          ],
        },
      ],
    };
    get.mockImplementation((url) => {
      if (url === '/stats/cockpit') return Promise.resolve({ data: { ...COCKPIT, dailyBrief: findingBrief } });
      if (url === '/user/scratchpad') return Promise.resolve({ data: { files: [] } });
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
    post.mockResolvedValue({ data: { ok: true } });

    renderHome();
    expect(
      await screen.findByRole('heading', {
        name: 'I believe I found an error on the following problems:',
      }),
    ).toBeTruthy();
    expect(screen.getByText('[P-0202]:')).toBeTruthy();
    expect(screen.getByText('The stated answer should be 2.')).toBeTruthy();
    expect(screen.queryByText('Subtracting 1 from both sides gives x = 2, not 3.')).toBeNull();

    const explain = screen.getByRole('button', { name: 'Explain more' });
    expect(explain).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(explain);
    expect(screen.getByText('Subtracting 1 from both sides gives x = 2, not 3.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show less' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByRole('link', { name: 'Go to problem' })).toHaveAttribute(
      'href',
      '/problem/p-audit',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/user/scout-findings/f1/dismiss'),
    );
    await waitFor(() => expect(screen.queryByText('[P-0202]:')).toBeNull());
  });

  it('keeps a finding visible and shows an error if dismiss fails', async () => {
    const findingBrief = {
      ...DAILY_BRIEF,
      sections: [
        {
          id: 'scout-errors',
          label: 'I believe I found an error on the following problems:',
          items: [
            {
              id: 'scout-finding-f1',
              findingId: 'f1',
              title: '[P-0202]:',
              detail: 'The stated answer should be 2.',
              more: 'Subtracting 1 from both sides gives x = 2, not 3.',
              to: '/problem/p-audit',
            },
          ],
        },
      ],
    };
    get.mockImplementation((url) => {
      if (url === '/stats/cockpit') return Promise.resolve({ data: { ...COCKPIT, dailyBrief: findingBrief } });
      if (url === '/user/scratchpad') return Promise.resolve({ data: { files: [] } });
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });
    post.mockRejectedValue(new Error('network'));

    renderHome();
    await screen.findByText('[P-0202]:');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not dismiss this finding. Try again.',
    );
    expect(screen.getByText('[P-0202]:')).toBeTruthy();
  });
});
