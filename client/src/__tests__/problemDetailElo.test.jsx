// @vitest-environment jsdom
//
// The manual Elo override is gone. The problem page now offers an appeal:
// a direction, 100+ characters of reasoning, a generated proposal, and an
// explicit approve/reject decision. This suite pins that flow.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() }));
const auth = vi.hoisted(() => ({ user: { id: 'author-9', name: 'Ada Author' } }));

vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({ user: auth.user }),
}));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <span>{latex}</span>,
}));

import ProblemDetail from '../v2/pages/ProblemDetail.jsx';
import { clearMyFeedbackCache } from '../components/RevealAnswerSolution.jsx';

const PROBLEM = {
  id: 'p1',
  displayId: 'RV-0001',
  latex: 'What is $2 + 2$?',
  stage: 'Endorsed',
  authorId: 'author-9',
  author: { id: 'author-9', firstName: 'Ada', lastName: 'Author' },
  createdAt: '2026-10-01T10:00:00Z',
  eloRating: 1938,
  eloConfidence: 0.65,
  solveCount: 3,
  topics: ['Algebra'],
  _canSeeSolution: true,
  feedbacks: [],
};

const REASON =
  'This is an AIME-level algebra problem, but the rating sits below the other AIME problems in this bank even though the solution needs two substitutions and a parity argument.';

const renderDetail = () =>
  render(
    <MemoryRouter initialEntries={['/problem/p1']}>
      <Routes>
        <Route path="/problem/:id" element={<ProblemDetail />} />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  vi.clearAllMocks();
  clearMyFeedbackCache();
  auth.user = { id: 'author-9', name: 'Ada Author' };
  api.get.mockImplementation((url) => {
    if (url === '/problems/p1') return Promise.resolve({ data: { ...PROBLEM } });
    return Promise.resolve({ data: [] });
  });
  api.post.mockImplementation((url) => {
    if (url === '/problems/p1/elo-appeals') {
      return Promise.resolve({
        data: {
          appeal: {
            id: 'appeal-1',
            proposedElo: 2050,
            confidence: 0.72,
            explanation:
              'The two-substitution solution and parity twist place this alongside other mid-AIME problems, not the easier bank.',
          },
        },
      });
    }
    if (url === '/problems/p1/elo-appeals/appeal-1/decide') {
      return Promise.resolve({
        data: {
          appeal: { id: 'appeal-1', status: 'approved' },
          problem: { id: 'p1', eloRating: 2050, eloConfidence: 0.72 },
        },
      });
    }
    return Promise.resolve({ data: {} });
  });
});

afterEach(cleanup);

const openAppeal = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Appeal Elo' }));
  expect(screen.getByRole('dialog', { name: 'Appeal Elo' })).toBeTruthy();
};

const fillAppeal = () => {
  fireEvent.click(screen.getByLabelText('Should be higher'));
  fireEvent.change(screen.getByLabelText('Why should it change?'), {
    target: { value: REASON },
  });
};

describe('problem detail Elo appeal', () => {
  it('generates a proposal, then applies it only after approval', async () => {
    renderDetail();
    await openAppeal();

    expect(screen.getByRole('button', { name: 'Generate proposal' }).disabled).toBe(true);
    fillAppeal();
    expect(screen.getByRole('button', { name: 'Generate proposal' }).disabled).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Generate proposal' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/problems/p1/elo-appeals', {
        direction: 'higher',
        reason: REASON,
      })
    );
    expect(await screen.findByText('Proposed Elo')).toBeTruthy();
    expect(screen.getByText('2,050')).toBeTruthy();
    expect(screen.getByText('Model confidence')).toBeTruthy();
    expect(screen.getByText('72%')).toBeTruthy();
    expect(
      screen.getByText(/two-substitution solution and parity twist/)
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Approve and apply' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        '/problems/p1/elo-appeals/appeal-1/decide',
        { decision: 'approve' }
      )
    );
    expect(await screen.findByText('Appeal approved. Elo updated to 2,050.')).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Appeal Elo' })).toBeNull();
    expect(screen.getByText('2050')).toBeTruthy();
  });

  it('rejects a proposal without changing the rating', async () => {
    api.post.mockImplementation((url) => {
      if (url === '/problems/p1/elo-appeals') {
        return Promise.resolve({
          data: { appeal: { id: 'appeal-2', proposedElo: 1800, explanation: 'A shorter route.' } },
        });
      }
      if (url === '/problems/p1/elo-appeals/appeal-2/decide') {
        return Promise.resolve({ data: { appeal: { id: 'appeal-2', status: 'rejected' } } });
      }
      return Promise.resolve({ data: {} });
    });

    renderDetail();
    await openAppeal();
    fillAppeal();
    fireEvent.click(screen.getByRole('button', { name: 'Generate proposal' }));
    await screen.findByText('Proposed Elo');

    fireEvent.click(screen.getByRole('button', { name: 'Reject appeal' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(
        '/problems/p1/elo-appeals/appeal-2/decide',
        { decision: 'reject' }
      )
    );
    expect(await screen.findByText('Appeal rejected. The Elo is unchanged.')).toBeTruthy();
    expect(screen.getByText('1938')).toBeTruthy();
  });

  it('keeps a short reason from calling the API', async () => {
    renderDetail();
    await openAppeal();

    fireEvent.change(screen.getByLabelText('Why should it change?'), {
      target: { value: 'It feels wrong.' },
    });

    expect(screen.getByRole('button', { name: 'Generate proposal' }).disabled).toBe(true);
    expect(document.getElementById('problem-elo-reason-help').textContent).toContain(
      '15 / 100 characters minimum'
    );
    expect(api.post).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Appeal Elo' })).toBeTruthy();
  });

  it('does not offer the control to a reader who cannot edit the problem', async () => {
    auth.user = { id: 'reader-1', name: 'Reader One' };
    api.get.mockImplementation((url) => {
      if (url === '/problems/p1')
        return Promise.resolve({ data: { ...PROBLEM, _canSeeSolution: false, feedbacks: [] } });
      return Promise.resolve({ data: [] });
    });
    renderDetail();

    expect(await screen.findByRole('heading', { name: 'Properties' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Appeal Elo' })).toBeNull();
  });
});
