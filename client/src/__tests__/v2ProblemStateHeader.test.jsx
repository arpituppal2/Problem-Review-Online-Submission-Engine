// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

expect.extend(jestDomMatchers);
afterEach(cleanup);

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('../utils/api.js', () => ({ default: api }));

import ProblemStateHeader from '../v2/components/ProblemStateHeader.jsx';

const reply = (overrides = {}) => ({
  data: {
    stage: 'Endorsed',
    requirement: 'Endorsed — ready for exam selection.',
    allowed: [],
    transitions: [],
    ...overrides,
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue(reply());
});

describe('ProblemStateHeader', () => {
  it('shows the stage without the requirement sentence when the surface opts out', async () => {
    api.get.mockResolvedValue(
      reply({
        allowed: ['feedback.leave'],
        transitions: [{ id: 'feedback.leave', label: 'Review this problem' }],
      })
    );

    render(
      <MemoryRouter>
        <ProblemStateHeader problemId="p1" displayId="AU-0026" showRequirement={false} />
      </MemoryRouter>
    );

    expect(await screen.findByText('Endorsed')).toBeInTheDocument();
    expect(screen.queryByText('Endorsed — ready for exam selection.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review this problem' })).toBeInTheDocument();
  });

  it('keeps the requirement sentence on surfaces that still show it', async () => {
    render(
      <MemoryRouter>
        <ProblemStateHeader problemId="p1" displayId="AU-0026" />
      </MemoryRouter>
    );

    expect(await screen.findByText('Endorsed — ready for exam selection.')).toBeInTheDocument();
  });

  it('renders a leading action beside the stage even when the strip is otherwise quiet', async () => {
    api.get.mockResolvedValue(
      reply({ stage: 'Needs Review', requirement: '', allowed: [], transitions: [] })
    );

    render(
      <MemoryRouter>
        <ProblemStateHeader
          problemId="p1"
          displayId="Needs Review"
          showRequirement={false}
          leadingActions={<button type="button">Expand Feedback</button>}
        />
      </MemoryRouter>
    );

    const stage = await screen.findByText('Needs Review');
    const feedback = screen.getByRole('button', { name: 'Expand Feedback' });
    expect(screen.getByRole('group', { name: 'Problem state' })).toContainElement(feedback);
    expect(stage.nextElementSibling).toContainElement(feedback);
  });

  it('keeps a leading action visible when state data is unavailable', () => {
    api.get.mockRejectedValueOnce(new Error('offline'));

    render(
      <MemoryRouter>
        <ProblemStateHeader
          problemId="p1"
          displayId="Needs Review"
          showRequirement={false}
          fallbackStage="Needs Review"
          leadingActions={<button type="button">Expand Feedback</button>}
        />
      </MemoryRouter>
    );

    const stage = screen.getByText('Needs Review');
    const feedback = screen.getByRole('button', { name: 'Expand Feedback' });
    expect(stage.nextElementSibling).toContainElement(feedback);
  });

  it('renders Archive as an icon-only action and can hide placement', async () => {
    api.get.mockResolvedValue(
      reply({
        allowed: ['problem.archive', 'problem.placement'],
        transitions: [
          { id: 'problem.archive', label: 'Archive' },
          { id: 'problem.placement', label: 'Record official placement' },
        ],
      })
    );

    render(
      <MemoryRouter>
        <ProblemStateHeader
          problemId="p1"
          displayId="AU-0026"
          showRequirement={false}
          hiddenActions={['problem.placement']}
        />
      </MemoryRouter>
    );

    const archive = await screen.findByRole('button', { name: 'Archive problem' });
    expect(archive).toHaveAttribute('title', 'Archive problem');
    expect(screen.queryByText('Record official placement')).not.toBeInTheDocument();
  });
});
