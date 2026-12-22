// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ScoutTranscript from '../v2/scout/ScoutTranscript.jsx';

afterEach(cleanup);

const chatWith = (timeline) => ({
  thread: { id: 't-1', messages: [], summaryThroughTurn: 0 },
  timeline,
  streaming: '',
  loading: false,
  pending: null,
});

const renderTranscript = (chat) => render(
  <ScoutTranscript chat={chat} reported={new Set()} locked={false} />
);

describe('Scout Task rows', () => {
  it('keeps a running task open with its title in the present tense and closes it when done', () => {
    const running = chatWith([
      {
        kind: 'tool', toolCallId: 's1', toolName: 'search_problems', phase: 'start',
        input: { query: 'algebra', topic: 'Algebra', elo_min: 1200 },
      },
    ]);
    const { rerender } = renderTranscript(running);

    const task = document.querySelector('[data-scout="task"][data-tool="search_problems"]');
    expect(task.getAttribute('data-phase')).toBe('start');
    expect(task.querySelectorAll('[data-slot="trace-line"][data-status="running"]').length).toBe(2);
    expect(task.querySelector('.scout-spin')).toBeTruthy();
    const trigger = screen.getByRole('button', { name: 'Searching the workspace inventory' });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.querySelector('.trace-chevron')).toBeTruthy();
    expect(screen.getByText('Searching for algebra')).toBeTruthy();
    expect(screen.getByText('Algebra')).toBeTruthy();
    expect(screen.getByText('Elo ≥ 1200')).toBeTruthy();

    rerender(
      <ScoutTranscript
        chat={chatWith([
          {
            kind: 'tool', toolCallId: 's1', toolName: 'search_problems', phase: 'end',
            input: { query: 'algebra', topic: 'Algebra', elo_min: 1200 }, resultCount: 2,
          },
        ])}
        reported={new Set()}
        locked={false}
      />
    );

    const done = screen.getByRole('button', { name: 'Searched the workspace inventory for algebra' });
    expect(done.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Algebra')).toBeNull();
    expect(screen.queryByText('Searching for algebra')).toBeNull();
    const doneLine = document.querySelector('[data-scout="task"][data-tool="search_problems"] [data-slot="trace-line"]');
    expect(doneLine.getAttribute('data-status')).toBeNull();
    expect(doneLine.querySelector('.lucide-circle-check')).toBeTruthy();

    fireEvent.click(done);
    expect(done.getAttribute('aria-expanded')).toBe('true');
    expect(screen.queryByText('Searching for algebra')).toBeNull();
    expect(screen.getByText('Algebra')).toBeTruthy();
    expect(screen.getByText('2 results')).toBeTruthy();
  });

  it('renders all seven scorecard dimensions with evidence after a quality audit', () => {
    const names = [
      'Clarity', 'Novelty', 'Surprise', 'Solution quality',
      'Approachability', 'Difficulty fit', 'Contest balance',
    ];
    const dimensions = names.map((name, index) => ({
      id: `dim-${index}`,
      name,
      score: 4,
      maxScore: 5,
      evidence: `Statement "Find the number of ordered pairs." Solution "Write a=4x and b=4y." ${name} evidence.`,
    }));
    const payload = {
      overallScore: 3.4,
      overallMaxScore: 5,
      overallBand: 'promising draft with fixes',
      humanTestSolversNote: 'Difficulty and gettable quality are estimates and need human test-solvers.',
      dimensions,
    };
    const { rerender } = renderTranscript(chatWith([
      {
        kind: 'tool', toolCallId: 'q1', toolName: 'score_problem_quality', phase: 'end',
        input: {}, output: payload,
      },
    ]));

    const trigger = screen.getByRole('button', { name: 'Scored problem quality' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Overall 3.4/5')).toBeTruthy();
    for (const name of names) expect(screen.getByText(name)).toBeTruthy();
    expect(document.querySelectorAll('.scout-scorecard__item')).toHaveLength(7);
    expect(screen.getAllByText(/Statement "Find the number of ordered pairs\."/)).toHaveLength(7);
    expect(screen.getByText(/need human test-solvers/)).toBeTruthy();

    rerender(
      <ScoutTranscript
        chat={chatWith([
          {
            kind: 'tool', toolCallId: 'q1', toolName: 'score_problem_quality', phase: 'end',
            input: {}, scorecard: payload,
          },
        ])}
        reported={new Set()}
        locked={false}
      />
    );
    const reopened = screen.getByRole('button', { name: 'Scored problem quality' });
    if (reopened.getAttribute('aria-expanded') !== 'true') fireEvent.click(reopened);
    expect(reopened.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelectorAll('.scout-scorecard__item')).toHaveLength(7);
  });

  it('marks a failed task with an alert circle and expands its reason', () => {
    renderTranscript(chatWith([
      {
        kind: 'tool', toolCallId: 'w1', toolName: 'web_search', phase: 'end',
        input: { query: 'S&P 500' }, error: 'Web search is limited to references.',
      },
    ]));

    expect(screen.getByText('Searched the web for S&P 500')).toBeTruthy();
    expect(screen.getByText('failed')).toBeTruthy();
    const task = document.querySelector('[data-scout="task"][data-tool="web_search"]');
    expect(task.getAttribute('data-error')).toBe('true');
    const line = task.querySelector('[data-slot="trace-line"]');
    expect(line.getAttribute('data-status')).toBe('error');
    expect(line.querySelector('.lucide-circle-alert')).toBeTruthy();
    const trigger = screen.getByRole('button', { name: /Searched the web for S&P 500/ });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Web search is limited to references.')).toBeNull();

    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Web search is limited to references.')).toBeTruthy();
    expect(task.querySelector('.scout-task__error')).toBeTruthy();
  });

  it('hides raw field names and internal error codes when a draft edit fails', () => {
    renderTranscript(chatWith([
      {
        kind: 'tool', toolCallId: 'e1', toolName: 'propose_problem_edit', phase: 'end',
        input: {
          reference: 'AU-0085',
          statement: 'Fixed statement.',
          solution: 'Fixed solution.',
          answer: '42',
          difficulty: 4,
        },
        fields: ['statement', 'solution', 'answer', 'difficulty'],
        error: 'EDIT_UNAVAILABLE',
      },
    ]));

    const task = document.querySelector('[data-scout="task"][data-tool="propose_problem_edit"]');
    expect(screen.getByText('Proposed a draft edit')).toBeTruthy();
    expect(screen.getByText('failed')).toBeTruthy();
    expect(task.getAttribute('data-error')).toBe('true');
    expect(task.querySelector('.lucide-circle-alert')).toBeTruthy();
    expect(task.querySelector('.trace-chevron')).toBeNull();
    expect(screen.queryByRole('button', { name: /Proposed a draft edit/ })).toBeNull();
    expect(screen.queryByText('EDIT_UNAVAILABLE')).toBeNull();
    for (const field of ['reference', 'statement', 'solution', 'answer', 'difficulty']) {
      expect(screen.queryByText(field)).toBeNull();
    }
    expect(task.querySelector('.scout-task__chips')).toBeNull();
    expect(task.querySelector('.scout-task__error')).toBeNull();
  });

  it('does not show raw field names while a draft edit is running', () => {
    renderTranscript(chatWith([
      {
        kind: 'tool', toolCallId: 'e0', toolName: 'propose_problem_edit', phase: 'start',
        input: {
          reference: 'AU-0085',
          statement: 'Fixed statement.',
          solution: 'Fixed solution.',
          answer: '42',
          difficulty: 4,
        },
      },
    ]));

    const task = document.querySelector('[data-scout="task"][data-tool="propose_problem_edit"]');
    expect(screen.getByText('Proposing a draft edit')).toBeTruthy();
    expect(task.querySelector('.scout-spin')).toBeTruthy();
    expect(task.querySelector('.trace-chevron')).toBeNull();
    expect(task.querySelector('.scout-task__chips')).toBeNull();
    for (const field of ['reference', 'statement', 'solution', 'answer', 'difficulty']) {
      expect(screen.queryByText(field)).toBeNull();
    }
  });
});
