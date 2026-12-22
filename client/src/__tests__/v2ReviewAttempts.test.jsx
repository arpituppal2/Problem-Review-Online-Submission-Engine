// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'reviewer', combinedElo: 1500 } }) }));
vi.mock('../utils/DemoContext.jsx', () => ({ useDemo: () => ({ isDemo: false }) }));
vi.mock('../components/latex/LatexEditor.jsx', () => ({
  default: ({ value, onChange, label }) => (
    <textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex, math }) => <span data-math={math ? 'true' : undefined}>{latex}</span>,
}));

import Review from '../v2/pages/Review.jsx';

const problem = {
  id: 'problem-1',
  displayId: 'P-1',
  latex: 'Question',
  authorId: 'author',
  rating: 1500,
  difficulty: 6,
  solution: 'Official solution text',
  answer: '42',
};

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  api.patch.mockResolvedValue({ data: {} });
  api.delete.mockResolvedValue({ data: { ok: true } });
  api.get.mockImplementation((url) => {
    if (url.startsWith('/feedback/attempts/mine/')) return Promise.resolve({ data: null });
    return Promise.resolve({ data: [problem] });
  });
});

function openReview(path = '/review/P-1') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/review/:id" element={<Review />} />
        <Route path="/review" element={<Review />} />
      </Routes>
    </MemoryRouter>
  );
}

async function openFiledVerdict() {
  openReview();
  await screen.findByText('Question');
  await screen.findByText('Official solution text');
}

function rateAll(value = 3) {
  for (const label of ['Creativity', 'Polish', 'Perceived difficulty']) {
    fireEvent.change(screen.getByRole('slider', { name: label }), {
      target: { value: String(value) },
    });
  }
}

describe('review desk', () => {
  it('reloads the authorized key after saving work and ignores the older redacted response', async () => {
    let resolveInitialDetail;
    let detailCalls = 0;
    const initialDetail = new Promise((resolve) => {
      resolveInitialDetail = resolve;
    });
    const queueProblem = {
      ...problem,
      answer: undefined,
      solution: undefined,
      latestRevisionId: 'rev-9',
    };
    api.get.mockImplementation((url) => {
      if (url.startsWith('/feedback/attempts/mine/')) return Promise.resolve({ data: null });
      if (url === '/feedback/reviewable') return Promise.resolve({ data: [queueProblem] });
      if (url.startsWith('/problems/')) {
        detailCalls += 1;
        return detailCalls === 1
          ? initialDetail
          : Promise.resolve({ data: { ...problem, latestRevisionId: 'rev-9' } });
      }
      return Promise.resolve({ data: [] });
    });
    api.post.mockResolvedValue({ data: { attemptId: 'a1', score: 1, summary: 'Correct answer.' } });

    openReview();
    await screen.findByText('Question');
    await waitFor(() => expect(detailCalls).toBe(1));
    fireEvent.change(screen.getByLabelText('Your work'), { target: { value: 'My reasoning' } });
    fireEvent.change(screen.getByLabelText('Your response'), { target: { value: '42' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit work' }));

    expect(await screen.findByText('Official solution text')).toBeTruthy();
    expect(detailCalls).toBe(2);
    await act(async () => {
      resolveInitialDetail({ data: { ...problem, solution: null, answer: null } });
    });
    expect(screen.getByText('Official solution text')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Endorse' }));
    fireEvent.click(screen.getByRole('button', { name: /^Submit/ }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        '/feedback',
        expect.objectContaining({ problemId: 'problem-1', revisionId: 'rev-9' })
      )
    );
  });

  it('posts work as an attempt and reveals the solution', async () => {
    api.post.mockResolvedValue({ data: { attemptId: 'a1', score: 1, summary: 'Correct answer.' } });
    openReview();
    await screen.findByText('Question');
    fireEvent.change(screen.getByLabelText('Your work'), { target: { value: 'My reasoning' } });
    fireEvent.change(screen.getByLabelText('Your response'), { target: { value: '42' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit work' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        '/feedback/problem-1/attempt',
        expect.objectContaining({ work: 'My reasoning', answer: '42' })
      )
    );
    expect(screen.getByText('Official solution text')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Your work' })).toBeNull();

    const submittedWork = screen.getByRole('region', { name: 'Your work' });
    const submittedAnswer = screen.getByRole('region', { name: 'Your answer' });
    expect(within(submittedWork).getByText('My reasoning')).toBeTruthy();
    expect(within(submittedAnswer).getByText('42')).toBeTruthy();
    expect(within(submittedAnswer).getByRole('button', { name: 'Correct' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(submittedAnswer).getByRole('button', { name: 'Incorrect' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('keeps work and maps a duplicate attempt to a clear message', async () => {
    api.post.mockRejectedValue({ response: { data: { error: { code: 'ATTEMPT_ALREADY_RECORDED' } } } });
    openReview();
    await screen.findByText('Question');
    fireEvent.change(screen.getByLabelText('Your work'), { target: { value: 'My reasoning' } });
    fireEvent.change(screen.getByLabelText('Your response'), { target: { value: '42' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit work' }));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/already recorded/i));
    expect(screen.getByLabelText('Your work').value).toBe('My reasoning');
  });

  it('reopens a misclicked submit for editing and discards the recorded attempt', async () => {
    api.post.mockResolvedValue({ data: { attemptId: 'a1', score: 1, summary: 'Correct answer.' } });
    openReview();
    await screen.findByText('Question');
    fireEvent.change(screen.getByLabelText('Your work'), { target: { value: 'My reasoning' } });
    fireEvent.change(screen.getByLabelText('Your response'), { target: { value: '42' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit work' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Back to solve' }));
    expect(screen.getByText(/discard this recorded attempt/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard and edit' }));

    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/feedback/attempts/a1'));
    expect((await screen.findByLabelText('Your work')).value).toBe('My reasoning');
    expect(screen.getByLabelText('Your response').value).toBe('42');
    expect(screen.queryByText('Official solution text')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Your answer' })).toBeNull();
  });

  it('discards a submitted attempt when Skip moves to the next problem', async () => {
    const second = {
      id: 'problem-2', displayId: 'P-2', latex: 'Second question', authorId: 'author',
      rating: 1500, difficulty: 6, solution: 'Second solution', answer: '7',
    };
    api.get.mockImplementation((url) => {
      if (url.startsWith('/feedback/attempts/mine/')) return Promise.resolve({ data: null });
      return Promise.resolve({ data: [problem, second] });
    });
    api.post.mockResolvedValue({ data: { attemptId: 'a1', score: 1, summary: 'Correct answer.' } });
    openReview();
    await screen.findByText('Question');
    fireEvent.change(screen.getByLabelText('Your work'), { target: { value: 'My reasoning' } });
    fireEvent.change(screen.getByLabelText('Your response'), { target: { value: '42' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit work' }));
    await screen.findByRole('button', { name: 'Back to solve' });

    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));

    await screen.findByText('Second question');
    expect(api.delete).toHaveBeenCalledWith('/feedback/attempts/a1');
  });

  it('restores a graded attempt without asking for work again', async () => {
    api.get.mockImplementation((url) => {
      if (url.startsWith('/feedback/attempts/mine/')) {
        return Promise.resolve({
          data: {
            attemptId: 'a1',
            work: 'My reasoning',
            answer: '42',
            score: 0,
            summary: 'The submitted answer does not match the recorded answer.',
          },
        });
      }
      return Promise.resolve({ data: [problem] });
    });
    openReview();
    await screen.findByText('Question');
    await screen.findByRole('region', { name: 'Your answer' });
    expect(screen.queryByText('The submitted answer does not match the recorded answer.')).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Your work' })).getByText('My reasoning')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Your answer' })).getByText('42')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Incorrect' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('textbox', { name: 'Your work' })).toBeNull();
  });

  it('files a needs-work verdict with three independent ratings', async () => {
    api.get.mockImplementation((url) => {
      if (url.startsWith('/feedback/attempts/mine/')) {
        return Promise.resolve({ data: { attemptId: 'a1', score: 1, summary: 'Correct answer.' } });
      }
      return Promise.resolve({ data: [problem] });
    });
    api.post.mockResolvedValue({ data: { id: 'feedback-1' } });
    await openFiledVerdict();

    fireEvent.click(screen.getByRole('button', { name: 'Needs work' }));
    fireEvent.change(document.querySelector('#verdict-comment'), { target: { value: 'Tighten the wording' } });
    rateAll(3);
    fireEvent.click(screen.getByRole('button', { name: /^Submit/ }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/feedback', {
        problemId: 'problem-1',
        items: [{ text: 'Tighten the wording', type: 'To do' }],
        quality: 3,
        ratings: { creativity: 3, quality: 3, difficulty: 3 },
      })
    );
  });

  it('explains a dimmed Submit under Needs work instead of leaving a dead button', async () => {
    api.get.mockImplementation((url) => {
      if (url.startsWith('/feedback/attempts/mine/')) {
        return Promise.resolve({ data: { attemptId: 'a1', score: 1, summary: 'Correct answer.' } });
      }
      return Promise.resolve({ data: [problem] });
    });
    api.post.mockResolvedValue({ data: { id: 'feedback-1' } });
    await openFiledVerdict();

    fireEvent.click(screen.getByRole('button', { name: 'Needs work' }));
    fireEvent.change(document.querySelector('#verdict-comment'), { target: { value: 'doh' } });

    // The rule is visible beside the field, counts what is missing, and is
    // what makes the disabled Submit make sense.
    const hint = screen.getByText(/5 more characters/);
    expect(hint.id).toBe('verdict-comment-hint');
    expect(document.querySelector('#verdict-comment').getAttribute('aria-describedby')).toBe(
      'verdict-comment-hint'
    );
    expect(screen.getByRole('button', { name: /^Submit review/ }).disabled).toBe(true);
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.change(document.querySelector('#verdict-comment'), {
      target: { value: 'The altitude foot needs to be stated as between B and C.' },
    });
    expect(screen.queryByText(/more characters/)).toBeNull();
    expect(screen.getByRole('button', { name: /^Submit review/ }).disabled).toBe(false);

    // The composer keeps an unsaved note as a draft; drop it so the next case
    // starts from a blank verdict.
    sessionStorage.clear();
  });

  it('endorses even when every rating is low', async () => {
    api.get.mockImplementation((url) => {
      if (url.startsWith('/feedback/attempts/mine/')) {
        return Promise.resolve({ data: { attemptId: 'a1', score: 1, summary: 'Correct answer.' } });
      }
      return Promise.resolve({ data: [problem] });
    });
    api.post.mockResolvedValue({ data: { id: 'feedback-1' } });
    await openFiledVerdict();

    fireEvent.click(screen.getByRole('button', { name: 'Endorse' }));
    rateAll(1);
    fireEvent.click(screen.getByRole('button', { name: /^Submit/ }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/feedback', {
        problemId: 'problem-1',
        items: [{ text: 'Endorsed — no changes requested.', type: 'Endorse' }],
        quality: 1,
        ratings: { creativity: 1, quality: 1, difficulty: 1 },
      })
    );
  });

  it('uses draggable evidence bars with tucked-away explanations', async () => {
    api.get.mockImplementation((url) => {
      if (url.startsWith('/feedback/attempts/mine/')) {
        return Promise.resolve({ data: { attemptId: 'a1', score: 1, summary: 'Correct answer.' } });
      }
      return Promise.resolve({ data: [problem] });
    });
    await openFiledVerdict();
    fireEvent.click(screen.getByRole('button', { name: 'Endorse' }));

    for (const [label, hint] of [
      ['Creativity', 'routine'],
      ['Polish', 'rough'],
      ['Perceived difficulty', 'easy'],
    ]) {
      const slider = screen.getByRole('slider', { name: label });
      expect(slider.min).toBe('0');
      expect(slider.max).toBe('10');
      expect(slider.value).toBe('0');
      expect(slider.getAttribute('aria-valuetext')).toBe('Unsure');
      expect(screen.queryByText(hint)).toBeNull();
      expect(screen.getByRole('button', { name: `About ${label}` })).toBeTruthy();
    }

    const help = screen.getByRole('button', { name: 'About Creativity' });
    fireEvent.focus(help);
    expect(screen.getByRole('tooltip').textContent).toContain('routine');
    fireEvent.blur(help);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('files a verdict with the scores left on Unsure', async () => {
    api.get.mockImplementation((url) => {
      if (url.startsWith('/feedback/attempts/mine/')) {
        return Promise.resolve({ data: { attemptId: 'a1', score: 1, summary: 'Correct answer.' } });
      }
      return Promise.resolve({ data: [problem] });
    });
    api.post.mockResolvedValue({ data: { id: 'feedback-1' } });
    await openFiledVerdict();

    const submit = screen.getByRole('button', { name: /^Submit/ });
    expect(submit.disabled).toBe(true);

    // The verdict is the only thing that gates filing now.
    fireEvent.click(screen.getByRole('button', { name: 'Endorse' }));
    await waitFor(() => expect(submit.disabled).toBe(false));

    expect(screen.getAllByRole('slider')[0].getAttribute('aria-valuetext')).toBe('Unsure');
    fireEvent.click(submit);

    await waitFor(() => expect(api.post).toHaveBeenCalled());
    const payload = api.post.mock.calls[0][1];
    expect(payload.ratings).toEqual({});
    expect(payload).not.toHaveProperty('quality');
  });

  it('offers Browse, Filters and Skip without queue chrome', async () => {
    openReview();
    await screen.findByText('Question');
    expect(screen.queryByRole('button', { name: 'Random' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Browse' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Filters' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Skip' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /preferences/i })).toBeNull();
    expect(screen.queryByText(/waiting/i)).toBeNull();
    expect(screen.queryByText(/^\d+\/\d+$/)).toBeNull();
  });

  it('resizes the work/preview split from the keyboard', async () => {
    openReview();
    await screen.findByText('Question');

    const separator = screen.getByRole('separator', { name: 'Resize work and preview' });
    expect(separator.getAttribute('aria-orientation')).toBe('horizontal');
    const before = Number(separator.getAttribute('aria-valuenow'));
    fireEvent.keyDown(separator, { key: 'ArrowDown' });

    await waitFor(() => {
      const next = screen.getByRole('separator', { name: 'Resize work and preview' });
      expect(Number(next.getAttribute('aria-valuenow'))).toBeGreaterThan(before);
    });
  });

  it('centers the work surface around previews without author or unlock copy', async () => {
    openReview();
    await screen.findByText('Question');

    expect(screen.getByText('ELO 1,500')).toBeTruthy();
    expect(screen.queryByText('Difficulty 6/10')).toBeNull();
    expect(screen.queryByText(/blind review mode/i)).toBeNull();
    expect(screen.queryByText(/unlock when your attempt is recorded/i)).toBeNull();
    expect(screen.queryByText('Author')).toBeNull();

    const preview = screen.getByLabelText('Preview');
    fireEvent.change(screen.getByLabelText('Your work'), { target: { value: 'My reasoning' } });
    fireEvent.change(screen.getByLabelText('Your response'), { target: { value: '42' } });

    expect(within(preview).getByText('Preview')).toBeTruthy();
    expect(within(preview).getByText('My reasoning')).toBeTruthy();
    expect(within(preview).getByText('42')).toBeTruthy();
  });

  it('scopes the queue with an Elo range in advanced mode', async () => {
    openReview();
    await screen.findByText('Question');
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    const sheet = screen.getByRole('dialog', { name: 'Filters' });

    // Simple is the default; Advanced reveals the Elo double-slider and the
    // reviewer's marker.
    expect(within(sheet).getByRole('button', { name: 'About your level' })).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Advanced' }));
    expect(sheet.textContent).toContain('You · 1,500');
    expect(sheet.querySelector('.v2-level__marker')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Lowest Elo'), { target: { value: '1600' } });
    fireEvent.change(screen.getByLabelText('Highest Elo'), { target: { value: '3000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save filters' }));
    // The only problem is rated 1500, below the chosen floor, so the range
    // says so instead of widening silently.
    expect(await screen.findByText('Nothing matches these filters right now.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('Question')).toBeTruthy();
  });

  it('renders the answer key as a math field', async () => {
    api.get.mockImplementation((url) => {
      if (url.startsWith('/feedback/attempts/mine/')) {
        return Promise.resolve({ data: { attemptId: 'a1', score: 1, summary: 'Correct answer.' } });
      }
      return Promise.resolve({ data: [problem] });
    });
    await openFiledVerdict();

    const pane = screen.getByText('Answer key').closest('.v2-verdict-pane');
    expect(within(pane).getByText('42').getAttribute('data-math')).toBe('true');
  });

  it('shows a permission error without pretending the review was saved', async () => {
    api.get.mockImplementation((url) => {
      if (url.startsWith('/feedback/attempts/mine/')) {
        return Promise.resolve({ data: { attemptId: 'a1', score: 1, summary: 'Correct answer.' } });
      }
      return Promise.resolve({ data: [problem] });
    });
    api.post.mockRejectedValue({
      response: { data: { error: { code: 'YOU_HAVE_ALREADY_SUBMITTED_FEEDBACK_FOR_THIS_ITEM' } } },
    });
    await openFiledVerdict();

    fireEvent.click(screen.getByRole('button', { name: 'Needs work' }));
    fireEvent.change(document.querySelector('#verdict-comment'), { target: { value: 'Improve the wording' } });
    rateAll(2);
    fireEvent.click(screen.getByRole('button', { name: /^Submit/ }));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/already reviewed/i));
    expect(document.querySelector('#verdict-comment').value).toBe('Improve the wording');
  });
});
