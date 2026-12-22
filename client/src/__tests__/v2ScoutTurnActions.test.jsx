// @vitest-environment jsdom
// The Scout page's reply controls do the work a demo turn asks for: a
// navigation action opens the problem, a stored draft opens Write with the
// statement in the editor, and a figure copies its TikZ code. These pin the
// three clicks the page used to answer with "Copied." and nothing else.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router-dom';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));
vi.mock('../utils/api.js', () => ({ default: api }));

const { default: ScoutPage } = await import('../v2/pages/Scout.jsx');

afterEach(() => {
  cleanup();
  delete api.streamPost;
});

function LocationProbe() {
  const location = useLocation();
  return (
    <>
      <div data-testid="location">{location.pathname}</div>
      <div data-testid="handoff">{JSON.stringify(location.state?.scoutDraft || null)}</div>
    </>
  );
}

const thread = (messages) => ({
  id: 't-1',
  title: 'Scout thread',
  kind: 'chat',
  pinnedAt: null,
  archivedAt: null,
  lastMessageAt: '2026-11-28T10:00:00.000Z',
  summaryThroughTurn: 0,
  tokens: 0,
  hasSummary: false,
  summary: null,
  messages,
});

const assistant = (id, content, trace) => ({
  id,
  role: 'assistant',
  content,
  trace,
  actions: {},
  refusalCode: null,
  createdAt: '2026-11-28T10:00:01.000Z',
});

function ApplyProbe() {
  const location = useLocation();
  const { id } = useParams();
  return (
    <>
      <div data-testid="location">{location.pathname}</div>
      <div data-testid="apply-fields">{JSON.stringify(location.state?.scoutApplyProposal?.fields || null)}</div>
      <div data-testid="apply-target">{id}</div>
    </>
  );
}

const renderPage = (messages, { fixProbe = null } = {}) => {
  api.get.mockImplementation(async (url) => {
    if (url === '/ai/scout/threads') {
      return { data: { threads: [{ ...thread(messages), messages: undefined }], nextCursor: null, cap: 20 } };
    }
    if (url === '/ai/scout/memories') {
      return { data: { memories: [], settings: {}, instructionsMax: 2000 } };
    }
    if (url === '/ai/scout/threads/t-1') {
      return { data: { thread: thread(messages), cap: 200 } };
    }
    throw new Error(`unexpected GET ${url}`);
  });
  return render(
    <MemoryRouter initialEntries={['/scout?thread=t-1']}>
      <Routes>
        {fixProbe ? <Route path="/problem/:id/fix" element={fixProbe} /> : null}
        <Route
          path="*"
          element={
            <>
              <ScoutPage />
              <LocationProbe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  api.patch.mockImplementation(async (_url, body) => ({
    data: { success: true, actions: { [body.proposalId]: { decision: body.decision } } },
  }));
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn(() => Promise.resolve()) },
  });
});

describe('Scout page — turn controls', () => {
  it('renders the stored action and sources, and opens the problem', async () => {
    renderPage([
      {
        id: 'm-1',
        role: 'user',
        content: 'Take me to a geo problem around 1200 elo',
        trace: {},
        actions: {},
        refusalCode: null,
        createdAt: '2026-11-28T10:00:00.000Z',
      },
      assistant('m-2', 'Closest match for Geometry near ~1,200 ELO: **EF-0003**.', {
        skill: 'chat',
        action: 'navigate',
        actionPath: '/problem/I-0025',
        actionLabel: 'Go to EF-0003',
        sources: [
          {
            label: 'EF-0003',
            title: 'An isosceles trapezoid has bases 6 and 10.',
            snippet: 'Geometry · ~1,689 ELO',
            path: '/problem/I-0025',
          },
        ],
      }),
    ]);

    expect(await screen.findByText(/Closest match for Geometry/)).toBeTruthy();
    expect(screen.getByText('Used 1 source')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Go to EF-0003' }));
    expect(screen.getByTestId('location').textContent).toBe('/problem/I-0025');
  });

  it('opens a stored draft in Write after recording the decision', async () => {
    const draft = {
      type: 'draft',
      statement: 'A regular hexagon has side length $2$. Find its longest diagonal.',
      solution: 'Twice the side length: $4$.',
      answer: '4',
      topic: 'Geometry',
      difficulty: 3,
    };
    renderPage([
      assistant('m-5', 'Here is a draft — Geometry, difficulty 3/10, answer 4.', {
        skill: 'draft-problem',
        proposal: 'draft',
        payload: draft,
      }),
    ]);

    const open = await screen.findByRole('button', { name: 'Open in Write' });
    fireEvent.click(open);

    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith('/ai/scout/messages/m-5/actions', {
        proposalId: 'm-5:0',
        decision: 'accept',
      })
    );
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/write'));
    expect(JSON.parse(screen.getByTestId('handoff').textContent)).toMatchObject({
      statement: draft.statement,
      answer: '4',
      topic: 'Geometry',
    });
  });

  it('renders reply text between stored tool calls and removes the bottom tool block', async () => {
    renderPage([
      {
        id: 'm-1', role: 'user', content: 'Do the steps', trace: {}, actions: {},
        refusalCode: null, createdAt: '2026-11-28T10:00:00.000Z',
      },
      assistant('m-2', 'All eight steps are done.', {
        skill: 'chat',
        timeline: [
          { kind: 'text', text: 'Dark mode is on.' },
          { kind: 'tool', toolCallId: 'c1', toolName: 'set_ui_theme', input: { preference: 'dark' }, phase: 'end' },
          { kind: 'text', text: 'I checked the S&P value.' },
          { kind: 'tool', toolCallId: 'c2', toolName: 'web_search', input: { query: 'S&P 500' }, phase: 'end', resultCount: 3 },
        ],
      }),
    ]);

    expect(await screen.findByText('Dark mode is on.')).toBeTruthy();
    const flow = document.querySelector('.scout-turn-flow');
    expect(flow).toBeTruthy();
    const text = flow.textContent;
    expect(text.indexOf('Dark mode is on.')).toBeLessThan(text.indexOf('Changed the theme to dark'));
    expect(text.indexOf('Changed the theme to dark')).toBeLessThan(text.indexOf('I checked the S&P value.'));
    expect(text.indexOf('I checked the S&P value.')).toBeLessThan(text.indexOf('Searched the web'));
    expect(text.indexOf('Searched the web')).toBeLessThan(text.indexOf('All eight steps are done.'));
    expect(screen.getByText('Searched the web for S&P 500')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Thought in|Researched in/ })).toBeNull();
    expect(screen.queryByText(/tool calls/i)).toBeNull();
    const searchTask = screen.getByRole('button', { name: 'Searched the web for S&P 500' });
    expect(searchTask.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('3 results')).toBeNull();
    fireEvent.click(searchTask);
    expect(searchTask.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('3 results')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Copy reply' }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      'Dark mode is on.\n\nI checked the S&P value.\n\nAll eight steps are done.'
    ));
  });

  it('shows truthful tool labels, result counts and failed reasons', async () => {
    renderPage([
      assistant('m-3', 'Done.', {
        skill: 'chat',
        timeline: [
          { kind: 'tool', toolName: 'open_problem', input: { reference: 'NW-0001' }, phase: 'end' },
          { kind: 'tool', toolName: 'navigate', input: { page: '/inventory' }, phase: 'end' },
          { kind: 'tool', toolName: 'draft_problem', input: { topic: 'Geometry', difficulty: 4 }, phase: 'end' },
          { kind: 'tool', toolName: 'search_problems', input: { query: 'geometry', elo_min: 1200 }, phase: 'end', resultCount: 2 },
          { kind: 'tool', toolName: 'list_memory', input: {}, phase: 'end', resultCount: 3 },
          { kind: 'tool', toolName: 'web_search', input: { query: 'S&P 500' }, phase: 'end', error: 'Web search is limited to references.' },
        ],
      }),
    ]);

    expect(await screen.findByText('Offered problem NW-0001')).toBeTruthy();
    expect(screen.getByText('Offered page: /inventory')).toBeTruthy();
    expect(screen.getByText('Prepared a draft')).toBeTruthy();
    expect(screen.getByText('Searched the workspace inventory for geometry')).toBeTruthy();
    expect(screen.getByText('failed')).toBeTruthy();
    const searchTask = screen.getByRole('button', { name: 'Searched the workspace inventory for geometry' });
    expect(searchTask.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(searchTask);
    expect(screen.getByText('Elo ≥ 1200')).toBeTruthy();
    expect(screen.getByText('2 results')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Listed memory notes' }));
    expect(screen.getByText('3 notes')).toBeTruthy();
    expect(screen.queryByText('Web search is limited to references.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Searched the web for S&P 500/ }));
    expect(screen.getByText('Web search is limited to references.')).toBeTruthy();
  });

  it('renders live text and tool calls inline while a tool is working', async () => {
    let release;
    let releaseFinal;
    const waiting = new Promise((resolve) => { release = resolve; });
    const finalGate = new Promise((resolve) => { releaseFinal = resolve; });
    const savedThread = thread([
      {
        id: 'm-1', role: 'user', content: 'Do the steps', trace: {}, actions: {},
        refusalCode: null, createdAt: '2026-11-28T10:00:00.000Z',
      },
      assistant('m-2', 'All eight steps are done.', {
        skill: 'chat',
        timeline: [
          { kind: 'text', text: 'Dark mode is on.' },
          { kind: 'tool', toolCallId: 'c1', toolName: 'set_ui_theme', input: { preference: 'dark' }, phase: 'end' },
          { kind: 'text', text: 'Now checking the S&P value.' },
          { kind: 'tool', toolCallId: 'c2', toolName: 'web_search', input: { query: 'S&P 500' }, phase: 'end', resultCount: 3 },
        ],
      }),
    ]);
    api.streamPost = vi.fn(async (_url, _payload, { onDelta, onEvent }) => {
      onDelta('Dark mode is on.');
      onEvent({ event: 'tool_start', payload: { toolCallId: 'c1', toolName: 'set_ui_theme', input: { preference: 'dark' } } });
      onEvent({ event: 'tool_end', payload: { toolCallId: 'c1', toolName: 'set_ui_theme', output: { applied: true } } });
      onDelta('Now checking the S&P value.');
      onEvent({ event: 'tool_start', payload: { toolCallId: 'c2', toolName: 'web_search', input: { query: 'S&P 500' } } });
      await waiting;
      onEvent({ event: 'tool_end', payload: { toolCallId: 'c2', toolName: 'web_search', output: { results: [{ title: 'S&P 500 live', url: 'https://example.com/sp' }, { title: 'B' }, { title: 'C' }] } } });
      await finalGate;
      onDelta('All eight steps are done.');
      return { data: { reply: 'All eight steps are done.', threadId: 't-1', turnId: 'm-2', thread: savedThread } };
    });
    renderPage([
      {
        id: 'm-0', role: 'user', content: 'Hello', trace: {}, actions: {},
        refusalCode: null, createdAt: '2026-11-28T09:59:00.000Z',
      },
    ]);
    expect(await screen.findByText('Hello')).toBeTruthy();

    const input = screen.getByRole('textbox', { name: 'Ask Scout' });
    fireEvent.change(input, { target: { value: 'Do the steps' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' }).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByText('Dark mode is on.')).toBeTruthy();
    expect(screen.getByText('Changed the theme to dark')).toBeTruthy();
    expect(screen.getByText('Now checking the S&P value.')).toBeTruthy();
    expect(screen.getByText('Searching the web')).toBeTruthy();
    expect(screen.getByText('Searching for S&P 500')).toBeTruthy();
    expect(screen.queryByText('working…')).toBeNull();
    const runningTask = document.querySelector('[data-scout="task"][data-tool="web_search"]');
    expect(runningTask.getAttribute('data-phase')).toBe('start');
    expect(runningTask.querySelectorAll('[data-slot="trace-line"][data-status="running"]').length).toBe(2);
    expect(runningTask.querySelector('.scout-spin')).toBeTruthy();
    const runningTrigger = screen.getByRole('button', { name: 'Searching the web' });
    expect(runningTrigger.getAttribute('aria-expanded')).toBe('true');
    expect(screen.queryByText('Thinking…')).toBeNull();

    release();
    expect(await screen.findByText('Thinking…')).toBeTruthy();
    const liveTask = screen.getByRole('button', { name: 'Searched the web for S&P 500' });
    expect(liveTask.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(liveTask);
    const liveLink = screen.getByRole('link', { name: /S&P 500 live/ });
    expect(liveLink.getAttribute('href')).toBe('https://example.com/sp');
    expect(liveLink.getAttribute('target')).toBe('_blank');
    fireEvent.click(liveTask);
    expect(liveTask.getAttribute('aria-expanded')).toBe('false');
    releaseFinal();
    expect(await screen.findByText('All eight steps are done.')).toBeTruthy();
    const finalTask = screen.getByRole('button', { name: 'Searched the web for S&P 500' });
    expect(finalTask.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(finalTask);
    expect(screen.getByText('3 results')).toBeTruthy();
  });

  it('renders consecutive tool calls as closed task rows with nested links and chips', async () => {
    renderPage([
      assistant('m-8', 'The image component is the likely cause.', {
        skill: 'chat',
        sources: [
          { label: 'NW-0001', title: 'Triangles', snippet: 'Geometry · Draft', path: '/problem/p-1' },
        ],
        timeline: [
          {
            kind: 'tool', toolCallId: 'c1', toolName: 'web_search', input: { query: 'next.js image cache key' }, phase: 'end', resultCount: 1,
            links: [{ label: 'nextjs.org', title: 'Image component', path: 'https://nextjs.org/docs/image' }],
          },
          { kind: 'tool', toolCallId: 'c2', toolName: 'search_problems', input: { query: 'geometry', topic: 'Geometry', elo_min: 1200 }, phase: 'end', resultCount: 1 },
          { kind: 'tool', toolCallId: 'c3', toolName: 'propose_problem_edit', input: { fields: ['statement', 'difficulty'] }, fields: ['statement', 'difficulty'], phase: 'end' },
        ],
      }),
    ]);

    expect(await screen.findByText('Searched the web for next.js image cache key')).toBeTruthy();
    expect(document.querySelector('[data-scout="tasks"] [data-slot="trace"]')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Thought in|Researched in/ })).toBeNull();
    const webTask = screen.getByRole('button', { name: 'Searched the web for next.js image cache key' });
    const searchTask = screen.getByRole('button', { name: 'Searched the workspace inventory for geometry' });
    const editTask = screen.getByRole('button', { name: 'Proposed a draft edit' });
    for (const task of [webTask, searchTask, editTask]) {
      expect(task.getAttribute('aria-expanded')).toBe('false');
      expect(task.querySelector('.trace-chevron')).toBeTruthy();
    }
    expect(screen.queryByRole('link', { name: /Image component/ })).toBeNull();
    expect(screen.queryByText('Geometry')).toBeNull();
    expect(screen.queryByText('statement')).toBeNull();

    fireEvent.click(webTask);
    expect(webTask.getAttribute('aria-expanded')).toBe('true');
    const webLink = screen.getByRole('link', { name: /Image component/ });
    expect(webLink.getAttribute('href')).toBe('https://nextjs.org/docs/image');
    expect(webLink.getAttribute('target')).toBe('_blank');
    fireEvent.click(webTask);
    expect(webTask.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('link', { name: /Image component/ })).toBeNull();

    fireEvent.click(searchTask);
    const problemLink = screen.getByRole('link', { name: /Triangles/ });
    expect(problemLink.getAttribute('href')).toBe('/problem/p-1');
    expect(screen.getByText('Geometry')).toBeTruthy();
    expect(screen.getByText('Elo ≥ 1200')).toBeTruthy();
    fireEvent.click(editTask);
    expect(screen.getByText('statement')).toBeTruthy();
    expect(screen.getByText('difficulty')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Used \d+ source/ })).toBeNull();
    expect(screen.getByText('The image component is the likely cause.')).toBeTruthy();
  });

  it('renders inline citations as source buttons with ordered hover cards', async () => {
    renderPage([
      assistant('m-10', 'See [1] and [2].', {
        skill: 'chat',
        sources: [
          { label: 'AC-0001', title: 'First source', snippet: 'Geometry', path: '/problem/p-1' },
          { label: 'AIME 2025', title: 'AIME 2025 Round 2 #4', snippet: 'Docs', path: 'https://nextjs.org/docs' },
        ],
        timeline: [
          {
            kind: 'tool', toolCallId: 's1', toolName: 'web_search', input: { query: 'geometry' }, phase: 'end',
            links: [{ label: 'nextjs.org', title: 'Second source', path: 'https://nextjs.org/docs' }],
          },
        ],
      }),
    ]);
    const firstButton = await screen.findByRole('button', { name: 'Source 1: AC-0001' });
    const secondButton = screen.getByRole('button', { name: 'Source 2: nextjs.org' });
    expect(firstButton.textContent).toBe('AC-0001');
    expect(secondButton.textContent).toBe('nextjs.org');

    fireEvent.focus(firstButton);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="inline-citation-card"]')?.textContent).toContain('First source');
    });
    const firstCard = document.querySelector('[data-slot="inline-citation-card"]');
    const firstLink = firstCard.querySelector('a');
    expect(firstLink.getAttribute('href')).toBe('/problem/p-1');
    expect(firstLink.getAttribute('target')).toBeNull();
    expect(firstLink.getAttribute('rel')).toBeNull();
    expect(firstLink.textContent).toContain('(opens problem preview)');
    expect(firstLink.textContent).not.toContain('(opens in a new tab)');
    expect(firstCard.textContent).not.toContain('Geometry');

    fireEvent.focus(secondButton);
    await waitFor(() => {
      const cards = [...document.querySelectorAll('[data-slot="inline-citation-card"]')];
      expect(cards.some((card) => card.textContent.includes('AIME 2025 Round 2 #4'))).toBe(true);
    });
    const secondCard = [...document.querySelectorAll('[data-slot="inline-citation-card"]')]
      .find((card) => card.textContent.includes('AIME 2025 Round 2 #4'));
    const secondLink = secondCard.querySelector('a');
    expect(secondLink.getAttribute('href')).toBe('https://nextjs.org/docs');
    expect(secondLink.getAttribute('target')).toBe('_blank');
    expect(secondLink.getAttribute('rel')).toContain('noopener');
    expect(secondLink.textContent).toContain('nextjs.org');
    expect(secondLink.textContent).toContain('(opens in a new tab)');
    expect(secondCard.textContent).toContain('AIME 2025 Round 2 #4');
  });

  it('marks finished tasks with a check circle and has no chain summary', async () => {
    renderPage([
      assistant('m-9', 'Found one match.', {
        skill: 'chat',
        timeline: [
          { kind: 'tool', toolCallId: 'r1', toolName: 'search_problems', input: { query: 'algebra' }, phase: 'end', resultCount: 1 },
          { kind: 'tool', toolCallId: 'r2', toolName: 'get_problem', input: { reference: 'NW-0001' }, phase: 'end' },
        ],
      }),
    ]);
    expect(await screen.findByText('Searched the workspace inventory for algebra')).toBeTruthy();
    expect(screen.getByText('Read problem NW-0001')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Researched in|Thought in|steps/i })).toBeNull();
    const searchTask = screen.getByRole('button', { name: 'Searched the workspace inventory for algebra' });
    expect(searchTask.getAttribute('aria-expanded')).toBe('false');
    expect(searchTask.querySelector('.lucide-circle-check')).toBeTruthy();
    const staticTask = document.querySelector('[data-scout="task"][data-tool="get_problem"]');
    expect(staticTask.getAttribute('data-slot')).toBe('trace-line');
    expect(staticTask.querySelector('.lucide-circle-check')).toBeTruthy();
  });

  it('opens the target editor with the proposal when Approve is clicked outside the editor', async () => {
    const proposal = {
      type: 'problem-edit',
      target: { page: '/problem/p-1/fix' },
      before: { statement: 'Find $x$.', difficulty: 3 },
      fields: { statement: 'Find $x^2$.', difficulty: 4 },
      rationale: 'Clearer and harder.',
    };
    renderPage([
      assistant('m-2', 'I suggested an edit.', {
        skill: 'chat', proposal: 'problem-edit', payload: proposal,
      }),
    ], { fixProbe: <ApplyProbe /> });

    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));

    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/ai/scout/messages/m-2/actions', {
      proposalId: 'm-2:0',
      decision: 'accept',
    }));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/problem/p-1/fix'));
    expect(screen.getByTestId('apply-target').textContent).toBe('p-1');
    expect(JSON.parse(screen.getByTestId('apply-fields').textContent)).toEqual(proposal.fields);
  });

  it('does not record Approve when a restored edit has no editor target', async () => {
    const proposal = {
      type: 'problem-edit',
      before: { statement: 'Find $x$.' },
      fields: { statement: 'Find $x^2$.' },
      rationale: 'Clearer.',
    };
    renderPage([
      assistant('m-2', 'I suggested an edit.', {
        skill: 'chat', proposal: 'problem-edit', payload: proposal,
      }),
    ]);

    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));

    expect(await screen.findByText(/Open the editor for this problem/)).toBeTruthy();
    expect(api.patch).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Approve' }).disabled).toBe(false);
  });

  it('greys an edit card as Unanswered as soon as a new message is sent after it', async () => {
    const proposal = {
      type: 'problem-edit',
      target: { page: '/problem/p-1/fix' },
      before: { statement: 'Find $x$.' },
      fields: { statement: 'Find $x^2$.' },
      rationale: 'Clearer.',
    };
    const originalRows = [
      {
        id: 'm-1', role: 'user', content: 'Change the problem', trace: {}, actions: {},
        refusalCode: null, createdAt: '2026-11-28T10:00:00.000Z',
      },
      assistant('m-2', 'I suggested an edit.', {
        skill: 'chat', proposal: 'problem-edit', payload: proposal,
      }),
    ];
    let resolvePost;
    api.post.mockImplementation(() => new Promise((resolve) => { resolvePost = resolve; }));
    renderPage(originalRows);

    expect(await screen.findByText('Draft edit proposal')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
    const input = screen.getByRole('textbox', { name: 'Ask Scout' });
    fireEvent.change(input, { target: { value: 'make it shorter' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' }).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(screen.getByText('make it shorter')).toBeTruthy());
    const pendingCard = document.querySelector('[data-scout="problem-edit-card"]');
    expect(pendingCard).toBeTruthy();
    expect(pendingCard.classList.contains('is-unanswered')).toBe(true);
    expect(pendingCard.getAttribute('data-unanswered')).toBe('true');
    expect(screen.getByText('Unanswered')).toBeTruthy();
    expect(pendingCard.textContent).toContain('Find $x^2$.');
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ask for Changes' })).toBeNull();

    const saved = thread([
      originalRows[0],
      {
        ...originalRows[1],
        actions: { 'm-2:0': { decision: 'unanswered', implicit: true } },
      },
      {
        id: 'm-3', role: 'user', content: 'make it shorter', trace: {}, actions: {},
        refusalCode: null, createdAt: '2026-11-28T10:00:03.000Z',
      },
      assistant('m-4', 'Here is a shorter edit.', { skill: 'chat' }),
    ]);
    resolvePost({ data: { reply: 'Here is a shorter edit.', threadId: 't-1', thread: saved } });
    expect(await screen.findByText('Here is a shorter edit.')).toBeTruthy();
    const savedCard = document.querySelector('[data-scout="problem-edit-card"]');
    expect(savedCard).toBeTruthy();
    expect(savedCard.classList.contains('is-unanswered')).toBe(true);
    expect(screen.getByText('Unanswered')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('keeps the edit card visible and greyed as Unanswered when the new message fails', async () => {
    const proposal = {
      type: 'problem-edit',
      target: { page: '/problem/p-1/fix' },
      before: { statement: 'Find $x$.' },
      fields: { statement: 'Find $x^2$.' },
      rationale: 'Clearer.',
    };
    renderPage([
      {
        id: 'm-1', role: 'user', content: 'Change the problem', trace: {}, actions: {},
        refusalCode: null, createdAt: '2026-11-28T10:00:00.000Z',
      },
      assistant('m-2', 'I suggested an edit.', {
        skill: 'chat', proposal: 'problem-edit', payload: proposal,
      }),
    ]);
    api.post.mockRejectedValueOnce(new Error('offline'));

    expect(await screen.findByText('Draft edit proposal')).toBeTruthy();
    const input = screen.getByRole('textbox', { name: 'Ask Scout' });
    fireEvent.change(input, { target: { value: 'make it shorter' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' }).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByText('Scout could not answer. Try again.')).toBeTruthy();
    const card = document.querySelector('[data-scout="problem-edit-card"]');
    expect(card).toBeTruthy();
    expect(card.classList.contains('is-unanswered')).toBe(true);
    expect(screen.getByText('Unanswered')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('shows an earlier edit card greyed as Unanswered in a reopened chat', async () => {
    const proposal = {
      type: 'problem-edit',
      before: { statement: 'Find $x$.' },
      fields: { statement: 'Find $x^2$.' },
      rationale: 'Clearer.',
    };
    renderPage([
      {
        id: 'm-1', role: 'user', content: 'Change the problem', trace: {}, actions: {},
        refusalCode: null, createdAt: '2026-11-28T10:00:00.000Z',
      },
      {
        ...assistant('m-2', 'I suggested an edit.', {
          skill: 'chat', proposal: 'problem-edit', payload: proposal,
        }),
        actions: { 'm-2:0': { decision: 'unanswered', implicit: true } },
      },
      {
        id: 'm-3', role: 'user', content: 'Use a different number', trace: {}, actions: {},
        refusalCode: null, createdAt: '2026-11-28T10:00:03.000Z',
      },
      assistant('m-4', 'I changed the proposal.', { skill: 'chat' }),
    ]);

    expect(await screen.findByText('I changed the proposal.')).toBeTruthy();
    expect(screen.getByText('I suggested an edit.')).toBeTruthy();
    const card = document.querySelector('[data-scout="problem-edit-card"]');
    expect(card).toBeTruthy();
    expect(card.classList.contains('is-unanswered')).toBe(true);
    expect(card.textContent).toContain('Find $x^2$.');
    expect(screen.getByText('Unanswered')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ask for Changes' })).toBeNull();
  });

  it('switches a draft edit proposal between raw TeX and a rendered preview', async () => {
    const proposal = {
      type: 'problem-edit',
      before: { statement: 'Find $x$.' },
      fields: { statement: 'Find $x^2$ when $\\frac{1}{x}=\\left(2\\right)$.' },
      rationale: 'Clearer statement.',
    };
    renderPage([
      {
        id: 'm-1', role: 'user', content: 'Make this clearer', trace: {}, actions: {},
        refusalCode: null, createdAt: '2026-11-28T10:00:00.000Z',
      },
      assistant('m-2', 'I suggested a clearer statement.', {
        skill: 'chat', proposal: 'problem-edit', payload: proposal,
      }),
    ]);

    expect(await screen.findByText('Draft edit proposal')).toBeTruthy();
    const card = document.querySelector('[data-scout="problem-edit-card"]');
    const added = card.querySelector('.scout-edit-line.is-added');
    expect(added.textContent).toContain('\\frac{1}{x}');
    expect(card.querySelector('.katex')).toBeNull();

    const previewButton = screen.getByRole('button', { name: 'Preview' });
    fireEvent.click(previewButton);
    expect(previewButton.getAttribute('aria-pressed')).toBe('true');
    expect(card.querySelector('.katex')).toBeTruthy();
    expect(card.querySelector('.scout-edit-line')).toBeNull();
    expect(screen.getByText('Clearer statement.')).toBeTruthy();

    const rawButton = screen.getByRole('button', { name: 'Raw TeX' });
    fireEvent.click(rawButton);
    expect(rawButton.getAttribute('aria-pressed')).toBe('true');
    expect(card.querySelector('.scout-edit-line.is-added').textContent).toContain('\\frac{1}{x}');
    expect(card.querySelector('.katex')).toBeNull();
  });

  it('shows a difficulty change inline as old → new instead of stacked diff lines', async () => {
    const proposal = {
      type: 'problem-edit',
      before: { difficulty: 3 },
      fields: { difficulty: 4 },
      rationale: 'Raises difficulty.',
    };
    renderPage([
      {
        id: 'm-1', role: 'user', content: 'Make it harder', trace: {}, actions: {},
        refusalCode: null, createdAt: '2026-11-28T10:00:00.000Z',
      },
      assistant('m-2', 'I raised the difficulty.', {
        skill: 'chat', proposal: 'problem-edit', payload: proposal,
      }),
    ]);

    expect(await screen.findByText('Draft edit proposal')).toBeTruthy();
    const card = document.querySelector('[data-scout="problem-edit-card"]');
    const difficulty = card.querySelector('[data-scout="edit-difficulty"]');
    expect(difficulty).toBeTruthy();
    expect(difficulty.querySelector('.scout-edit-scalar__old').textContent).toBe('3');
    expect(difficulty.querySelector('.scout-edit-scalar__arrow').textContent).toBe('→');
    expect(difficulty.querySelector('.scout-edit-scalar__new').textContent).toBe('4');
    expect(difficulty.querySelector('.sr-only').textContent).toContain('from 3 to 4');
    expect(card.querySelector('.scout-edit-line')).toBeNull();
    expect(card.querySelector('[data-scout="edit-worddiff"]')).toBeNull();
    expect(within(card).queryByRole('button', { name: /Show (full|compact) diff/i })).toBeNull();
  });

  it('shows a compact word diff for a small typo edit and can expand to the full diff', async () => {
    const before = 'Compute the miminimumum possible value of the expression over all positive integers with the given constraint and prove that no smaller choice can occur in the allowed range of the problem.';
    const after = before.replace('miminimumum', 'minimum');
    const unchangedSolution = 'This unchanged solution stays in the revision but must not print in the raw diff card.';
    const proposal = {
      type: 'problem-edit',
      before: { statement: before, solution: unchangedSolution },
      fields: { statement: after, solution: unchangedSolution },
      rationale: 'Fixes the typo.',
    };
    renderPage([
      {
        id: 'm-1', role: 'user', content: 'Fix the typo', trace: {}, actions: {},
        refusalCode: null, createdAt: '2026-11-28T10:00:00.000Z',
      },
      assistant('m-2', 'Fixed the typo.', {
        skill: 'chat', proposal: 'problem-edit', payload: proposal,
      }),
    ]);

    expect(await screen.findByText('Draft edit proposal')).toBeTruthy();
    const card = document.querySelector('[data-scout="problem-edit-card"]');
    expect(card.querySelector('[data-scout="edit-worddiff"]')).toBeTruthy();
    expect(card.querySelector('.scout-edit-line')).toBeNull();
    expect(card.querySelector('.scout-edit-worddiff__del').textContent).toBe('miminimumum');
    expect(card.querySelector('.scout-edit-worddiff__add').textContent).toBe('minimum');
    expect(card.textContent).toContain('…');
    expect(card.textContent).not.toContain('miminimumum possible value of the expression over all positive integers');
    expect(card.textContent).not.toContain(unchangedSolution);
    expect(card.querySelectorAll('.scout-edit-field')).toHaveLength(1);

    fireEvent.click(within(card).getByRole('button', { name: 'Show full diff' }));
    expect(card.querySelector('.scout-edit-worddiff')).toBeNull();
    expect(card.querySelector('.scout-edit-line.is-removed').textContent).toContain('miminimumum');
    expect(card.querySelector('.scout-edit-line.is-added').textContent).toContain('minimum');

    fireEvent.click(within(card).getByRole('button', { name: 'Show compact diff' }));
    expect(card.querySelector('[data-scout="edit-worddiff"]')).toBeTruthy();
    expect(card.querySelector('.scout-edit-line')).toBeNull();
  });

  it('sends Ask for Changes as the visible note with previous fields in hidden context', async () => {
    const proposal = {
      type: 'problem-edit',
      before: { statement: 'Find $x$.', answer: '2' },
      fields: { statement: 'Find $x^2$.', answer: '4' },
      rationale: 'Adds a square.',
    };
    const original = thread([
      {
        id: 'm-1', role: 'user', content: 'Change the problem', trace: {}, actions: {},
        refusalCode: null, createdAt: '2026-11-28T10:00:00.000Z',
      },
      assistant('m-2', 'I suggested an edit.', {
        skill: 'chat', proposal: 'problem-edit', payload: proposal,
      }),
    ]);
    const saved = thread([
      {
        id: 'm-1', role: 'user', content: 'Change the problem', trace: {}, actions: {},
        refusalCode: null, createdAt: '2026-11-28T10:00:00.000Z',
      },
      assistant('m-2', 'I suggested an edit.', {
        skill: 'chat', proposal: 'problem-edit', payload: proposal,
      }),
      {
        id: 'm-3', role: 'user', content: "Actually, let's use abcd", trace: {}, actions: {},
        refusalCode: null, createdAt: '2026-11-28T10:00:03.000Z',
      },
      assistant('m-4', 'Here is the revised proposal.', { skill: 'chat' }),
    ]);
    renderPage([
      {
        id: 'm-1', role: 'user', content: 'Change the problem', trace: {}, actions: {},
        refusalCode: null, createdAt: '2026-11-28T10:00:00.000Z',
      },
      assistant('m-2', 'I suggested an edit.', {
        skill: 'chat', proposal: 'problem-edit', payload: proposal,
      }),
    ]);
    api.post.mockResolvedValue({ data: { reply: 'Here is the revised proposal.', threadId: original.id, thread: saved } });

    expect(await screen.findByText('Draft edit proposal')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ask for Changes' }));
    fireEvent.change(screen.getByLabelText('What should Scout change?'), {
      target: { value: "Actually, let's use abcd" },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/ai/scout/turns', expect.any(Object)));
    const [path, body] = api.post.mock.calls[0];
    expect(path).toBe('/ai/scout/turns');
    expect(body.message).toBe("Actually, let's use abcd");
    expect(body.message).not.toContain('Revise the proposed edit');
    expect(body.message).not.toContain('Previous proposed fields');
    expect(body.context.editRevision).toEqual({
      requestedChanges: "Actually, let's use abcd",
      previousFields: proposal.fields,
      previousBefore: proposal.before,
      rationale: proposal.rationale,
    });
    expect(await screen.findByText("Actually, let's use abcd")).toBeTruthy();
    const transcript = document.querySelector('.scout-transcript').textContent;
    expect(transcript).toContain("Actually, let's use abcd");
    expect(transcript).not.toContain('Revise the proposed edit');
    expect(transcript).not.toContain('Previous proposed fields');
  });

  it('copies a stored figure code and says so', async () => {
    const code = '\\begin{tikzpicture}\n\\draw (0,0) -- (2,0) -- (1,1.6) -- cycle;\n\\end{tikzpicture}';
    renderPage([
      assistant('m-7', 'Here is a triangle as TikZ.', {
        skill: 'tikz',
        proposal: 'tikz',
        payload: { type: 'tikz', code, label: 'a triangle' },
      }),
    ]);

    fireEvent.click(await screen.findByRole('button', { name: /Copy figure/ }));

    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(code));
    expect(await screen.findByText('Figure copied.')).toBeTruthy();
  });
});

describe('Scout question cards', () => {
  const questionsProposal = {
    type: 'questions',
    questions: [
      { id: 'q1', question: 'Which tone should I use?', options: ['Formal', 'Casual'] },
      { id: 'q2', question: 'What should stay?', options: ['Short title', 'Long title'] },
    ],
  };
  const savedAnswers = [
    { questionId: 'q1', question: 'Which tone should I use?', answer: 'Formal', other: false },
    { questionId: 'q2', question: 'What should stay?', answer: 'Keep the short title', other: true },
  ];
  const questionRows = [
    {
      id: 'm-1', role: 'user', content: 'Edit my draft', trace: {}, actions: {},
      refusalCode: null, createdAt: '2026-11-28T10:00:00.000Z',
    },
    assistant('m-2', 'Choose before I edit.', {
      skill: 'chat', proposal: 'questions', payload: questionsProposal,
    }),
  ];

  it('renders choices with Other and sends the answers as the next message', async () => {
    renderPage(questionRows);

    expect(await screen.findByText('Scout has questions')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
    const submit = screen.getByRole('button', { name: 'Send answers' });
    expect(submit.disabled).toBe(true);
    const groups = screen.getAllByRole('radiogroup');
    expect(groups).toHaveLength(2);
    fireEvent.click(within(groups[0]).getByRole('radio', { name: 'Formal' }));
    fireEvent.click(within(groups[1]).getByRole('radio', { name: 'Other' }));
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Other answer for question 2'), {
      target: { value: 'Keep the short title' },
    });
    expect(submit.disabled).toBe(false);

    api.patch.mockImplementationOnce(async (_url, body) => ({
      data: { success: true, actions: { [body.proposalId]: { decision: 'answered', answers: body.answers } } },
    }));
    const saved = thread([
      questionRows[0],
      { ...questionRows[1], actions: { 'm-2:0': { decision: 'answered', answers: savedAnswers } } },
      {
        id: 'm-3', role: 'user', content: 'Answers to your questions:\n1. Which tone should I use?\n   Answer: Formal',
        trace: {}, actions: {}, refusalCode: null, createdAt: '2026-11-28T10:00:03.000Z',
      },
      assistant('m-4', 'Thanks, I will make the edit.', { skill: 'chat' }),
    ]);
    api.post.mockResolvedValue({ data: { reply: 'Thanks, I will make the edit.', threadId: 't-1', thread: saved } });

    fireEvent.click(submit);

    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/ai/scout/messages/m-2/actions', {
      proposalId: 'm-2:0', decision: 'answered', answers: savedAnswers,
    }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/ai/scout/turns', expect.any(Object)));
    const [, body] = api.post.mock.calls[0];
    expect(body.message).toContain('Answers to your questions:');
    expect(body.message).toContain('1. Which tone should I use?');
    expect(body.message).toContain('Answer: Formal');
    expect(body.message).toContain('2. What should stay?');
    expect(body.message).toContain('Answer: Other: Keep the short title');
    expect(await screen.findByText('Thanks, I will make the edit.')).toBeTruthy();
    const card = document.querySelector('[data-scout="question-card"]');
    expect(card.getAttribute('data-answered')).toBe('true');
    expect(card.textContent).toContain('Answered');
    expect(card.textContent).toContain('Keep the short title');
    expect(card.querySelector('input')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('shows saved answers read-only when a chat is reopened', async () => {
    renderPage([
      questionRows[0],
      {
        ...assistant('m-2', 'Choose before I edit.', {
          skill: 'chat',
          proposal: 'questions',
          payload: questionsProposal,
          timeline: [{ kind: 'tool', toolCallId: 'ask-1', toolName: 'ask_questions', input: {}, phase: 'end', resultCount: 2 }],
        }),
        actions: { 'm-2:0': { decision: 'answered', answers: savedAnswers } },
      },
    ]);

    expect(await screen.findByText('Scout has questions')).toBeTruthy();
    expect(screen.getByText('Asked 2 questions')).toBeTruthy();
    expect(screen.getByText('Answered')).toBeTruthy();
    expect(screen.getByText('Formal')).toBeTruthy();
    expect(screen.getByText('Other: Keep the short title')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send answers' })).toBeNull();
    expect(document.querySelector('[data-scout="question-card"] input')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('keeps the card active when sending the answers fails', async () => {
    renderPage(questionRows);
    expect(await screen.findByText('Scout has questions')).toBeTruthy();
    const groups = screen.getAllByRole('radiogroup');
    fireEvent.click(within(groups[0]).getByRole('radio', { name: 'Formal' }));
    fireEvent.click(within(groups[1]).getByRole('radio', { name: 'Short title' }));
    api.post.mockRejectedValueOnce(new Error('offline'));

    fireEvent.click(screen.getByRole('button', { name: 'Send answers' }));

    expect(await screen.findByText('Scout could not answer. Try again.')).toBeTruthy();
    expect(api.patch).not.toHaveBeenCalled();
    const card = document.querySelector('[data-scout="question-card"]');
    expect(card.getAttribute('data-answered')).toBeNull();
    expect(card.textContent).not.toContain('Answered');
    expect(screen.getByRole('button', { name: 'Send answers' })).toBeTruthy();
  });

  it('marks an old question card Unanswered after a later message', async () => {
    renderPage([
      questionRows[0],
      questionRows[1],
      {
        id: 'm-3', role: 'user', content: 'Never mind, make it formal.', trace: {}, actions: {},
        refusalCode: null, createdAt: '2026-11-28T10:00:03.000Z',
      },
      assistant('m-4', 'Done.', { skill: 'chat' }),
    ]);

    expect(await screen.findByText('Done.')).toBeTruthy();
    const card = document.querySelector('[data-scout="question-card"]');
    expect(card.getAttribute('data-unanswered')).toBe('true');
    expect(card.textContent).toContain('Unanswered');
    expect(screen.queryByRole('button', { name: 'Send answers' })).toBeNull();
    expect(card.querySelector('input')).toBeNull();
  });

  it('treats an option named __other__ as a normal choice', async () => {
    renderPage([
      questionRows[0],
      assistant('m-2', 'Pick one.', {
        skill: 'chat',
        proposal: 'questions',
        payload: {
          type: 'questions',
          questions: [{ id: 'q1', question: 'Pick one?', options: ['__other__', 'Plain'] }],
        },
      }),
    ]);

    expect(await screen.findByText('Scout has a question')).toBeTruthy();
    const group = screen.getAllByRole('radiogroup')[0];
    fireEvent.click(within(group).getByRole('radio', { name: '__other__' }));
    expect(screen.getByRole('button', { name: 'Send answers' }).disabled).toBe(false);
    expect(screen.getByLabelText('Other answer for question 1').value).toBe('');
  });
});
