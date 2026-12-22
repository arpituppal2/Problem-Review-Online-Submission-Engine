/**
 * Scout can ask up to five structured multiple-choice questions in one turn,
 * each with two to six options plus the automatic Other free-text answer. The
 * tool result becomes a `questions` proposal, the route stores its bounded
 * payload and answers, and the demo tool uses the same normaliser.
 */
import { describe, expect, it } from 'vitest';
import { SCOUT_AGENT_TOOLS, runScoutAgentLoop } from '../lib/scoutAgent.js';
import { SCOUT_TOOLS, runScoutTool } from '../lib/scoutTools.js';
import { runDemoScoutTool } from '../lib/demoScout.js';
import { turnEvents } from '../lib/scoutReports.js';
import {
  MAX_SCOUT_QUESTIONS,
  askQuestionsToolResult,
  normalizeScoutAnswers,
  normalizeScoutQuestions,
} from '../lib/scoutQuestions.js';
import { AGENT_GUIDANCE, EDITOR_GUIDANCE, TOOL_GUIDANCE } from '../lib/scoutSkills.js';

const questionInput = {
  questions: [
    { question: 'Which tone should I use?', options: ['Formal', 'Casual'] },
    { question: 'What should stay?', options: ['Short title', 'Long title'] },
  ],
};

describe('Scout question tool', () => {
  it('declares at most five questions with two to six options and an automatic Other answer', () => {
    const tool = SCOUT_AGENT_TOOLS.find((entry) => entry.function?.name === 'ask_questions');
    expect(tool).toBeTruthy();
    const questionSchema = tool.function.parameters.properties.questions;
    expect(questionSchema.minItems).toBe(1);
    expect(questionSchema.maxItems).toBe(5);
    const item = questionSchema.items;
    expect(item.required).toEqual(['question', 'options']);
    expect(item.properties.options.minItems).toBe(2);
    expect(item.properties.options.maxItems).toBe(6);
    expect(tool.function.description).toMatch(/up to 5/i);
    expect(tool.function.description).toMatch(/Other free-text answer/i);
    expect(tool.function.description).toMatch(/do not include Other/i);
    expect(SCOUT_TOOLS.find((entry) => entry.id === 'propose.questions')).toMatchObject({
      approval: 'none',
      writes: false,
    });
  });

  it('normalises questions, caps the list at five and drops Other or repeated options', () => {
    expect(MAX_SCOUT_QUESTIONS).toBe(5);
    const six = Array.from({ length: 6 }, (_, index) => ({
      question: `Question ${index + 1}?`,
      options: ['A', 'B', 'Other', 'A', 'C', 'D', 'E', 'F', 'G'],
    }));
    const normalized = normalizeScoutQuestions(six);
    expect(normalized.ok).toBe(true);
    expect(normalized.questions).toHaveLength(5);
    expect(normalized.questions[0]).toEqual({
      id: 'q1',
      question: 'Question 1?',
      options: ['A', 'B', 'C', 'D', 'E', 'F'],
    });
    expect(normalizeScoutQuestions([]).ok).toBe(false);
    expect(normalizeScoutQuestions([{ question: 'Pick one', options: ['Yes'] }]).ok).toBe(false);
    expect(normalizeScoutQuestions([{ question: 'Pick one', options: ['Yes', 'Other'] }]).ok).toBe(false);
  });

  it('returns the same questions proposal for live Scout and the demo workspace', async () => {
    const live = await runScoutTool(null, { name: 'ask_questions', args: questionInput });
    const demo = await runDemoScoutTool({ name: 'ask_questions', args: questionInput });
    const expected = {
      type: 'questions',
      questions: [
        { id: 'q1', question: 'Which tone should I use?', options: ['Formal', 'Casual'] },
        { id: 'q2', question: 'What should stay?', options: ['Short title', 'Long title'] },
      ],
    };
    for (const result of [live, demo]) {
      expect(result.proposal).toEqual(expected);
      expect(result.payload).toMatchObject({ asked: true, count: 2, questions: expected.questions });
    }
    const invalid = await runScoutTool(null, { name: 'ask_questions', args: { questions: [] } });
    expect(invalid.proposal).toBeUndefined();
    expect(invalid.payload.error).toBe('INVALID_QUESTIONS');
  });

  it('keeps the question payload in turn events so the card survives a reload', () => {
    const events = turnEvents({
      skill: 'chat',
      proposal: {
        type: 'questions',
        questions: [{ id: 'q1', question: 'Which tone?', options: ['Formal', 'Casual'] }],
      },
    });
    expect(events.proposal).toBe('questions');
    expect(events.payload.type).toBe('questions');
    expect(events.payload.questions).toEqual([{ id: 'q1', question: 'Which tone?', options: ['Formal', 'Casual'] }]);
  });

  it('validates answers against the stored options and keeps Other free text', () => {
    const questions = [{ id: 'q1', question: 'Which tone?', options: ['Formal', 'Casual'] }];
    expect(normalizeScoutAnswers([{ questionId: 'q1', answer: 'Formal', other: false }], questions)).toMatchObject({
      ok: true,
      answers: [{ questionId: 'q1', question: 'Which tone?', answer: 'Formal', other: false }],
    });
    expect(normalizeScoutAnswers([{ questionId: 'q1', answer: 'Something else', other: true }], questions)).toMatchObject({
      ok: true,
      answers: [{ answer: 'Something else', other: true }],
    });
    expect(normalizeScoutAnswers([{ questionId: 'q1', answer: 'Loud', other: false }], questions).ok).toBe(false);
    expect(normalizeScoutAnswers([{ questionId: 'q9', answer: 'Formal', other: false }], questions).ok).toBe(false);
    expect(normalizeScoutAnswers([], questions).ok).toBe(false);
    expect(normalizeScoutAnswers([{ questionId: 'q1', answer: '   ', other: true }], questions).ok).toBe(false);
  });

  it('routes ask_questions through the shared agent loop', async () => {
    let calls = 0;
    const run = await runScoutAgentLoop({
      messages: [{ role: 'user', content: 'Ask me which tone before editing.' }],
      call: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            content: '',
            toolCalls: [{
              id: 'ask-call',
              type: 'function',
              function: { name: 'ask_questions', arguments: JSON.stringify(questionInput) },
            }],
          };
        }
        return { content: 'Choose an option on the card before I edit.' };
      },
      execute: (name, args) => runScoutTool(null, { name, args }),
    });
    expect(run.proposal).toMatchObject({ type: 'questions' });
    expect(run.proposal.questions).toHaveLength(2);
    expect(run.reply).toBe('Choose an option on the card before I edit.');
    expect(run.timeline.find((item) => item.toolName === 'ask_questions')).toMatchObject({ resultCount: 2 });
    expect(askQuestionsToolResult({ questions: questionInput.questions }).payload.count).toBe(2);
  });

  it('keeps one question card per turn and ignores later tool proposals', async () => {
    const callScript = [
      {
        content: '',
        toolCalls: [
          { id: 'ask-1', type: 'function', function: { name: 'ask_questions', arguments: JSON.stringify(questionInput) } },
          { id: 'ask-2', type: 'function', function: { name: 'ask_questions', arguments: JSON.stringify({ questions: [{ question: 'Second card?', options: ['Yes', 'No'] }] }) } },
        ],
      },
      {
        content: '',
        toolCalls: [{
          id: 'draft-1',
          type: 'function',
          function: { name: 'draft_problem', arguments: JSON.stringify({ statement: 'Draft statement', solution: 'Solution', answer: '1' }) },
        }],
      },
      { content: 'Pick an option on the card.' },
    ];
    let step = 0;
    const run = await runScoutAgentLoop({
      messages: [{ role: 'user', content: 'Ask me before editing.' }],
      call: async () => callScript[step++],
      execute: (name, args) => {
        if (name === 'draft_problem') return { payload: { prepared: true }, proposal: { type: 'draft-problem', statement: 'Draft statement' } };
        return runScoutTool(null, { name, args });
      },
    });
    expect(run.proposal).toMatchObject({ type: 'questions' });
    expect(run.proposal.questions).toHaveLength(2);
    expect(run.proposal.questions[0].question).toBe('Which tone should I use?');
    expect(run.proposal.questions[0].id).toBe('q1');
    expect(run.reply).toBe('Pick an option on the card.');
    expect(run.timeline.filter((item) => item.toolName === 'ask_questions')).toHaveLength(2);
  });

  it('tells the model when and how to use the question card', () => {
    expect(TOOL_GUIDANCE).toContain('ask_questions');
    expect(TOOL_GUIDANCE).toMatch(/2 to 6 concise options/i);
    expect(AGENT_GUIDANCE).toMatch(/multiple-choice questions with an Other text answer/i);
    expect(EDITOR_GUIDANCE).toContain('ask_questions');
    expect(EDITOR_GUIDANCE).not.toContain('no multiple-choice question card');
  });
});
