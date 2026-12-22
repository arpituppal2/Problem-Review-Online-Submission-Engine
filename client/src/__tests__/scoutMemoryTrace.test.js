import { describe, expect, it } from 'vitest';
import { humanizeMemoryLabel, toolDetail, toolErrorDetail, toolStepChips, toolStepTitle } from '../v2/scout/scoutToolTrace.js';

describe('Scout memory trace labels', () => {
  it('turns raw snake_case memory keys into readable labels', () => {
    expect(humanizeMemoryLabel('preferred_nt_topic')).toBe('Preferred NT topic');
    expect(humanizeMemoryLabel('disliked_geom_style')).toBe('Disliked geometry style');
    expect(humanizeMemoryLabel('Preferred NT topic')).toBe('Preferred NT topic');
    expect(toolStepChips({
      toolName: 'save_memory',
      input: { key: 'preferred_nt_topic', value: 'secret' },
    })).toEqual(['Preferred NT topic']);
    expect(toolDetail({
      toolName: 'delete_memory',
      input: { key: 'disliked_geom_style' },
    })).toBe('Disliked geometry style');
  });

  it('shows the no-mathematical-problem message instead of a failed score title', () => {
    expect(toolStepTitle({
      toolName: 'score_problem_quality',
      phase: 'end',
      error: 'No mathematical problem to score. Add a mathematical problem statement before running the quality scorecard.',
    })).toBe('No mathematical problem to score');
  });

  it('keeps only editable field names on draft edit rows', () => {
    expect(toolStepChips({
      toolName: 'propose_problem_edit',
      phase: 'start',
      input: { reference: 'AU-0085', statement: 'secret', difficulty: 4 },
    })).toEqual([]);
    expect(toolStepChips({
      toolName: 'propose_problem_edit',
      phase: 'end',
      input: { reference: 'AU-0085', statement: 'secret', difficulty: 4 },
      output: { fields: { statement: 'secret', difficulty: 4 } },
    })).toEqual(['statement', 'difficulty']);
    expect(toolStepChips({
      toolName: 'propose_problem_edit',
      phase: 'end',
      fields: ['reference', 'statement', 'difficulty'],
    })).toEqual(['statement', 'difficulty']);
    expect(toolDetail({
      toolName: 'propose_problem_edit',
      phase: 'end',
      input: { reference: 'AU-0085', statement: 'secret' },
    })).toBe('Fields: statement');
  });

  it('drops internal error codes but keeps plain failure reasons', () => {
    expect(toolErrorDetail({ error: 'EDIT_UNAVAILABLE' })).toBe('');
    expect(toolErrorDetail({ error: 'EDIT_UNAVAILABLE: open the editor first' })).toBe('');
    expect(toolErrorDetail({ error: 'Web search is limited to references.' })).toBe('Web search is limited to references.');
  });
});
