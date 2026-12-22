import { afterEach, describe, expect, it, vi } from 'vitest';
import { callNvidiaNim } from '../lib/nvidiaNimClient.js';
import { runScoutAgentLoop } from '../lib/scoutAgent.js';
import { executeScout } from '../lib/scoutSkills.js';
import { runDemoScoutTurn, buildDemoScoutSignals } from '../lib/demoScout.js';
import { parseTikz } from '../lib/scoutSkills.js';
import { generateScoutTitle } from '../lib/scoutThreads.js';
import { webSearch } from '../lib/scoutTools.js';
import {
  DEMO_ARCHIVED,
  DEMO_EXAMS,
  DEMO_LEADERBOARD,
  DEMO_NOTIFICATIONS,
  DEMO_ORGANIZATION,
  DEMO_PROBLEMS,
  DEMO_USER,
  DEMO_USERS,
} from '../lib/demoData.js';

const demoState = () => ({
  organization: { current: DEMO_ORGANIZATION },
  users: { current: [DEMO_USER, ...DEMO_USERS] },
  problems: { current: DEMO_PROBLEMS },
  archived: { current: DEMO_ARCHIVED },
  myFeedback: { current: [] },
  exams: { current: DEMO_EXAMS },
  leaderboard: DEMO_LEADERBOARD,
  notifications: { current: DEMO_NOTIFICATIONS.map((row) => ({ ...row, organizationId: DEMO_ORGANIZATION.id })) },
});

const demoIdentity = { userId: DEMO_USER.id, role: 'prose_manager', workspace: DEMO_ORGANIZATION.name, name: `${DEMO_USER.firstName} ${DEMO_USER.lastName}` };

const toolReply = (toolName, args, final = 'Done.') => {
  let calls = 0;
  return async () => {
    calls += 1;
    if (calls === 1) {
      return {
        content: '',
        toolCalls: [{ id: 'call_tool', type: 'function', function: { name: toolName, arguments: JSON.stringify(args || {}) } }],
      };
    }
    return final;
  };
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const sse = (chunks) => {
  const encoder = new TextEncoder();
  let index = 0;
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    body: {
      getReader: () => ({
        read: async () => {
          if (index >= chunks.length) return { done: true, value: undefined };
          const value = encoder.encode(chunks[index]);
          index += 1;
          return { done: false, value };
        },
      }),
    },
  };
};

const frame = (delta) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`;

describe('Scout reasoning and typed SSE frames', () => {
  it('asks the model to think and streams reasoning separately from text', async () => {
    vi.stubEnv('NVIDIA_NIM_API_KEY', 'test-key');
    const requests = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      requests.push(JSON.parse(init.body));
      return sse([
        frame({ reasoning_content: 'First I check ' }),
        frame({ reasoning_content: 'the workspace.' }),
        frame({ content: 'Hello' }),
        frame({ content: ' there.' }),
        'data: [DONE]\n\n',
      ]);
    }));
    const reasoning = [];
    const deltas = [];
    const result = await callNvidiaNim({
      messages: [{ role: 'user', content: 'Hi' }],
      stream: true,
      onDelta: (text) => deltas.push(text),
      onReasoning: (text) => reasoning.push(text),
    });
    expect(requests[0].chat_template_kwargs).toEqual({ thinking: true });
    expect(reasoning.join('')).toBe('First I check the workspace.');
    expect(deltas.join('')).toBe('Hello there.');
    expect(result.content).toBe('Hello there.');
  });

  it('emits the tool action on the end event so the route can send client_action', async () => {
    const events = [];
    let calls = 0;
    const run = await runScoutAgentLoop({
      messages: [{ role: 'user', content: 'open my inbox' }],
      call: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            content: '',
            toolCalls: [{
              id: 'call_1',
              type: 'function',
              function: { name: 'navigate', arguments: JSON.stringify({ page: 'inbox' }) },
            }],
          };
        }
        return 'Opened your inbox.';
      },
      execute: async () => ({
        payload: { found: true, path: '/inbox', label: 'Go to Inbox' },
        action: { type: 'navigate', path: '/inbox', label: 'Go to Inbox' },
      }),
      onToolEvent: (event) => events.push(event),
    });
    expect(run.action).toEqual({ type: 'navigate', path: '/inbox', label: 'Go to Inbox' });
    expect(events.map((event) => event.phase)).toEqual(['start', 'end']);
    expect(events[1].action).toEqual({ type: 'navigate', path: '/inbox', label: 'Go to Inbox' });
  });

  it('runs single-intent UI turns through the model tool loop in live and demo', async () => {
    const liveCalls = [];
    const live = await executeScout({
      db: {
        problem: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []), count: vi.fn(async () => 0) },
        feedback: { findMany: vi.fn(async () => []) },
      },
      organizationId: 'org-a',
      message: 'switch to dark mode',
      context: {},
      callModel: async (messages, _ids, options) => {
        liveCalls.push({ messages, hasTools: Array.isArray(options?.tools) && options.tools.length > 0 });
        if (liveCalls.length === 1) {
          return {
            content: '',
            toolCalls: [{
              id: 'call_theme',
              type: 'function',
              function: { name: 'set_ui_theme', arguments: JSON.stringify({ preference: 'dark' }) },
            }],
          };
        }
        return 'Switched to dark mode.';
      },
    });
    expect(liveCalls.length).toBe(2);
    expect(liveCalls[0].hasTools).toBe(true);
    expect(live.action).toMatchObject({ type: 'set_theme', preference: 'dark' });

    let demoCalls = 0;
    const demo = await runDemoScoutTurn({
      message: 'open my inbox',
      context: { page: '/scout' },
      state: { problems: { current: [] }, exams: { current: [] } },
      callModel: async () => {
        demoCalls += 1;
        if (demoCalls === 1) {
          return {
            content: '',
            toolCalls: [{
              id: 'call_nav',
              type: 'function',
              function: { name: 'navigate', arguments: JSON.stringify({ page: 'inbox' }) },
            }],
          };
        }
        return 'Opened your inbox.';
      },
    });
    expect(demoCalls).toBe(2);
    expect(demo.action).toMatchObject({ type: 'navigate', path: '/inbox' });
  });
});

describe('Scout reasoning effort and workspace signals', () => {
  it('sends reasoning_effort low for Fast and high for Deep', async () => {
    vi.stubEnv('NVIDIA_NIM_API_KEY', 'test-key');
    const seen = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      seen.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'ok' } }] }) };
    }));
    await callNvidiaNim({ messages: [{ role: 'user', content: 'Hi' }], reasoningEffort: 'low' });
    await callNvidiaNim({ messages: [{ role: 'user', content: 'Hi' }], reasoningEffort: 'high' });
    expect(seen[0].reasoning_effort).toBe('low');
    expect(seen[1].reasoning_effort).toBe('high');
  });

  it('uses the model for every TikZ request with no seeded figure', async () => {
    const reply = 'Here is a trefoil-style curve.\n```latex\n\\begin{tikzpicture}\n\\draw[thick] (0,0) .. controls (1,1) and (-1,1) .. (0,0);\n\\end{tikzpicture}\n```';
    let calls = 0;
    const turn = await runDemoScoutTurn({
      message: 'Draw a TikZ diagram of the triangle',
      context: { page: '/scout' },
      state: demoState(),
      identity: demoIdentity,
      callModel: async () => {
        calls += 1;
        return reply;
      },
    });
    expect(calls).toBe(1);
    expect(turn.reply).toContain('controls');
    expect(turn.reply).toContain('\\begin{tikzpicture}');
    expect(turn.proposal).toBeNull();
  });

  it('builds demo signals from real workspace state', () => {
    const result = buildDemoScoutSignals(demoState());
    const labels = result.suggestions.map((row) => row.label);
    expect(labels).toContain('Review Blocker');
    expect(labels).toContain('Ideation');
    expect(result.suggestions.every((row) => row.label && row.message && row.icon)).toBe(true);
    expect(result.suggestions.length).toBeGreaterThanOrEqual(3);
    expect(result.suggestions.length).toBeLessThanOrEqual(4);
    expect(result.empty).toBe(false);
  });
});

describe('TikZ parsing', () => {
  it('extracts a tikzpicture from a full wrapped document', () => {
    const parsed = parseTikz(JSON.stringify({
      reply: 'Here is a trefoil.',
      code: '\\documentclass{article}\n\\usepackage{tikz}\n\\begin{document}\n\\begin{tikzpicture}\n\\draw[thick] (0,0) .. controls (1,1) .. (0,0);\n\\end{tikzpicture}\n\\end{document}',
    }));
    expect(parsed.proposal?.type).toBe('tikz');
    expect(parsed.proposal?.code).toContain('\\begin{tikzpicture}');
    expect(parsed.proposal?.code).not.toContain('documentclass');
  });
});

describe('Demo Scout has workspace, archive, exam, leaderboard and inbox context', () => {
  it('gives the model the demo workspace context for identity questions', async () => {
    const prompts = [];
    const callModel = vi.fn(async (args) => {
      prompts.push(JSON.stringify(args.messages));
      return 'You are Jordan Lee in Demo Review Workspace.';
    });
    const who = await runDemoScoutTurn({
      message: 'who am I?',
      context: { page: '/scout' },
      state: demoState(),
      identity: demoIdentity,
      callModel,
    });
    expect(who.reply).toContain('Jordan Lee');
    expect(callModel).toHaveBeenCalledTimes(1);
    expect(prompts[0]).toContain('Demo Review Workspace');
    expect(prompts[0]).not.toContain("You're in PROSE");

    const org = await runDemoScoutTurn({
      message: 'what organization are we in?',
      context: { page: '/scout' },
      state: demoState(),
      identity: demoIdentity,
      callModel,
    });
    expect(org.reply).toContain('Demo Review Workspace');
    expect(callModel).toHaveBeenCalledTimes(2);
    expect(prompts[1]).toContain('Demo Review Workspace');
  });

  it('counts the archived problems instead of calling the archive empty', async () => {
    let seen = null;
    const turn = await runDemoScoutTurn({
      message: 'anything in the archive that is worth restoring?',
      context: { page: '/archive' },
      state: demoState(),
      identity: demoIdentity,
      callModel: async ({ messages }) => {
        if (!messages.some((row) => row.role === 'tool')) {
          return {
            content: '',
            toolCalls: [{ id: 'call_search', type: 'function', function: { name: 'search_problems', arguments: JSON.stringify({ query: 'anything in the archive that is worth restoring?', stage: 'Archived' }) } }],
          };
        }
        seen = messages;
        return 'Twelve archived problems are in the archive.';
      },
    });
    expect(turn.reply).toContain('Twelve archived');
    const toolRow = seen.find((row) => row.role === 'tool');
    expect(toolRow.content).toContain('"count":18');
    expect(toolRow.content).toContain('BO-0005');
    const overview = await runDemoScoutTurn({
      message: 'how many archived problems are there?',
      context: { page: '/archive' },
      state: demoState(),
      identity: demoIdentity,
      callModel: toolReply('workspace_overview', {}, 'There are 12 archived problems.'),
    });
    expect(overview.reply).toContain('12 archived');
  });

  it('reads the leaderboard top rows and the caller position', async () => {
    let toolOutput = '';
    const turn = await runDemoScoutTurn({
      message: 'who are the top 3 in the leaderboard?',
      context: { page: '/leaderboard' },
      state: demoState(),
      identity: demoIdentity,
      callModel: async ({ messages }) => {
        if (!messages.some((row) => row.role === 'tool')) {
          return {
            content: '',
            toolCalls: [{ id: 'call_lb', type: 'function', function: { name: 'leaderboard', arguments: JSON.stringify({ limit: 3 }) } }],
          };
        }
        toolOutput = messages.find((row) => row.role === 'tool').content;
        return 'The top three rows and your own rank are in the leaderboard.';
      },
    });
    expect(turn.reply).toContain('leaderboard');
    const payload = JSON.parse(toolOutput.slice(toolOutput.indexOf('{'), toolOutput.lastIndexOf('}') + 1));
    expect(payload.entries).toHaveLength(3);
    expect(payload.entries[0].author).toBeTruthy();
    expect(payload.entries[0]).toHaveProperty('rank', 1);
    expect(payload.you.author).toBe('Jordan Lee');
    expect(payload.you).toHaveProperty('rank');
  });

  it('reads exam slots and the inbox', async () => {
    let examOutput = '';
    const exam = await runDemoScoutTurn({
      message: 'which problems are in exam-2?',
      context: { page: '/exams/exam-2' },
      state: demoState(),
      identity: demoIdentity,
      callModel: async ({ messages }) => {
        if (!messages.some((row) => row.role === 'tool')) {
          return {
            content: '',
            toolCalls: [{ id: 'call_exam', type: 'function', function: { name: 'get_exam', arguments: JSON.stringify({ reference: 'exam-2' }) } }],
          };
        }
        examOutput = messages.find((row) => row.role === 'tool').content;
        return 'Exam 2 has three problems.';
      },
    });
    expect(exam.reply).toContain('three problems');
    expect(examOutput).toContain('Demo 2026 — Readiness Review');
    expect(examOutput).toContain('BO-0001');
    expect(examOutput).toContain('"slotted":5');

    let inboxOutput = '';
    const inbox = await runDemoScoutTurn({
      message: 'what is in my inbox?',
      context: { page: '/inbox' },
      state: demoState(),
      identity: demoIdentity,
      callModel: async ({ messages }) => {
        if (!messages.some((row) => row.role === 'tool')) {
          return {
            content: '',
            toolCalls: [{ id: 'call_inbox', type: 'function', function: { name: 'inbox_overview', arguments: JSON.stringify({}) } }],
          };
        }
        inboxOutput = messages.find((row) => row.role === 'tool').content;
        return 'Your inbox has unread items.';
      },
    });
    expect(inbox.reply).toContain('unread');
    expect(inboxOutput).toContain('"unread"');
    expect(inboxOutput).toContain('notif-stale-review');
  });

  it('opens and collapses the sidebar through the model tool loop', async () => {
    let calls = 0;
    const live = await executeScout({
      db: {
        problem: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []), count: vi.fn(async () => 0) },
        feedback: { findMany: vi.fn(async () => []) },
      },
      organizationId: 'org-a',
      message: 'collapse the sidebar',
      context: {},
      callModel: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            content: '',
            toolCalls: [{ id: 'call_side', type: 'function', function: { name: 'toggle_sidebar', arguments: '{}' } }],
          };
        }
        return 'Toggled the sidebar.';
      },
    });
    expect(calls).toBe(2);
    expect(live.action).toMatchObject({ type: 'toggle_sidebar' });

    const demo = await runDemoScoutTurn({
      message: 'collapse the sidebar',
      context: { page: '/scout' },
      state: demoState(),
      identity: demoIdentity,
      callModel: toolReply('toggle_sidebar', {}, 'Toggled the sidebar.'),
    });
    expect(demo.action).toMatchObject({ type: 'toggle_sidebar' });
  });
});

describe('AI chat names', () => {
  it('asks the model for a short title and keeps the fallback on failure', async () => {
    const title = await generateScoutTitle({
      message: 'what is a prime number',
      fallback: 'what is a prime number',
      callModel: async () => ({ content: 'Prime Number Definition' }),
    });
    expect(title).toBe('Prime Number Definition');

    const fallback = await generateScoutTitle({
      message: 'what is a prime number',
      fallback: 'what is a prime number',
      callModel: async () => ({ content: 'Scout: Member: what is a prime number' }),
    });
    expect(fallback).toBe('what is a prime number');
  });
});

describe('Scout abort propagation', () => {
  it('passes the abort signal to the provider fetch and rejects with AbortError', async () => {
    vi.stubEnv('NVIDIA_NIM_API_KEY', 'test-key');
    const controller = new AbortController();
    let seenSignal = null;
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      seenSignal = init.signal;
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        body: {
          getReader: () => ({
            read: () => new Promise((resolve, reject) => {
              const onAbort = () => {
                const err = new Error('Aborted');
                err.name = 'AbortError';
                reject(err);
              };
              if (init.signal?.aborted) onAbort();
              else init.signal?.addEventListener('abort', onAbort, { once: true });
            }),
          }),
        },
      };
    }));
    const pending = callNvidiaNim({
      messages: [{ role: 'user', content: 'Hi' }],
      stream: true,
      signal: controller.signal,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(seenSignal).toBe(controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('does not call the provider when the signal is already aborted', async () => {
    vi.stubEnv('NVIDIA_NIM_API_KEY', 'test-key');
    const controller = new AbortController();
    controller.abort();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(callNvidiaNim({
      messages: [{ role: 'user', content: 'Hi' }],
      signal: controller.signal,
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects a demo turn before work when its signal is aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(runDemoScoutTurn({
      message: 'Hello',
      state: demoState(),
      signal: controller.signal,
    })).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('Scout web search', () => {
  it('decodes DuckDuckGo links, entities and drops unrelated results', async () => {
    const html = `
      <div class="result results_links results_links_deep web-result">
        <h2 class="result__title"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.hmmt.org%2Farchive%2F282&rut=x">February 2025 &#0183; HMMT</a></h2>
        <a class="result__snippet" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.hmmt.org%2Farchive%2F282">HMMT February 2025 rounds and archives.</a>
      </div>
      <div class="result results_links results_links_deep web-result">
        <h2 class="result__title"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Ffinance.yahoo.com%2Fquote%2F%255EGSPC">S&amp;P 500 Index</a></h2>
        <a class="result__snippet">Latest S&amp;P 500 market data.</a>
      </div>`;
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => html })));
    const result = await webSearch('HMMT February 2025 rounds', { limit: 4 });
    expect(result.results).toHaveLength(1);
    expect(result.results[0].url).toBe('https://www.hmmt.org/archive/282');
    expect(result.results[0].title).toContain('·');
    expect(result.results[0].title).not.toContain('S&P');
  });
});
