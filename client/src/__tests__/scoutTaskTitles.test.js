import { describe, expect, it } from 'vitest';
import { TOOL_LABELS, TOOL_RUNNING_LABELS, toolActiveStep, toolStepChips, toolStepTitle } from '../v2/scout/scoutToolTrace.js';

describe('Scout task titles', () => {
  it('has a present-tense label for every tool', () => {
    for (const tool of Object.keys(TOOL_LABELS)) {
      expect(TOOL_RUNNING_LABELS[tool]).toBeTruthy();
    }
  });

  it('uses present tense while a task runs and past tense once it is done', () => {
    expect(toolStepTitle({ toolName: 'web_search', phase: 'start', input: { query: 'S&P 500' } }))
      .toBe('Searching the web');
    expect(toolStepTitle({ toolName: 'web_search', phase: 'end', input: { query: 'S&P 500' } }))
      .toBe('Searched the web for S&P 500');
    expect(toolStepTitle({ toolName: 'search_problems', phase: 'start', input: { query: 'geometry' } }))
      .toBe('Searching the workspace inventory');
    expect(toolStepTitle({ toolName: 'search_problems', phase: 'end', input: { topic: 'Geometry' } }))
      .toBe('Searched the workspace inventory for Geometry');
    expect(toolStepTitle({ toolName: 'set_ui_theme', phase: 'start', input: { preference: 'dark' } }))
      .toBe('Changing the theme to dark');
    expect(toolStepTitle({ toolName: 'set_ui_theme', phase: 'end', input: { preference: 'dark' } }))
      .toBe('Changed the theme to dark');
    expect(toolStepTitle({ toolName: 'get_problem', phase: 'start', input: { reference: 'NW-0001' } }))
      .toBe('Reading problem NW-0001');
    expect(toolStepTitle({ toolName: 'get_problem', phase: 'end', input: { reference: 'NW-0001' } }))
      .toBe('Read problem NW-0001');
    expect(toolStepTitle({ toolName: 'navigate', phase: 'start', input: { page: '/inventory' } }))
      .toBe('Offering page: /inventory');
    expect(toolStepTitle({ toolName: 'propose_problem_edit', phase: 'start', input: {} }))
      .toBe('Proposing a draft edit');
    expect(toolStepTitle({ toolName: 'draft_problem', phase: 'start', input: {} }))
      .toBe('Preparing a draft');
    expect(toolStepTitle({ toolName: 'find_similar_problems', phase: 'start', input: { query: 'triangles' } }))
      .toBe('Running the collision checker');
    expect(toolStepTitle({ toolName: 'find_similar_problems', phase: 'end', input: { query: 'triangles' } }))
      .toBe('Ran the collision checker for triangles');
    expect(toolStepTitle({ toolName: 'search_external_problems', phase: 'start', input: { query: 'lifting the exponent' } }))
      .toBe('Searching the external problem corpus');
    expect(toolStepTitle({ toolName: 'search_external_problems', phase: 'end', input: { query: 'lifting the exponent' } }))
      .toBe('Searched the external problem corpus for lifting the exponent');
    expect(toolStepTitle({ toolName: 'get_problems', phase: 'start', input: { scope: 'active' } }))
      .toBe('Reading active inventory...');
    expect(toolStepTitle({ toolName: 'get_problems', phase: 'end', output: { problems: [{}, {}, {}] } }))
      .toBe('Read 3 problems');
    expect(toolStepTitle({ toolName: 'get_problems', phase: 'end', output: { problems: [{}] } }))
      .toBe('Read 1 problem');
    expect(toolStepTitle({ toolName: 'get_problems', phase: 'start', input: { scope: 'archived' } }))
      .toBe('Reading archived problems...');
  });

  it('shows difficulty range chips for a problem search', () => {
    expect(toolStepChips({
      toolName: 'search_problems',
      input: { topic: 'Algebra', elo_min: 1400, difficulty_min: 5, difficulty_max: 6 },
    })).toEqual(['Algebra', 'Elo ≥ 1400', 'Difficulty ≥ 5/10', 'Difficulty ≤ 6/10']);
  });

  it('names the current nested step while a search task runs', () => {
    expect(toolActiveStep({ toolName: 'web_search', phase: 'start', input: { query: 'S&P 500' } }))
      .toBe('Searching for S&P 500');
    expect(toolActiveStep({ toolName: 'search_external_problems', phase: 'start', input: { query: 'lifting the exponent' } }))
      .toBe('Searching external corpus for lifting the exponent');
    expect(toolStepChips({
      toolName: 'search_external_problems',
      input: { topic: 'Number Theory', eloMin: 1300, eloMax: 1750 },
    })).toEqual(['Number Theory', 'Elo ≥ 1300', 'Elo ≤ 1750']);
    expect(toolActiveStep({ toolName: 'search_problems', phase: 'start', input: { query: 'geometry' } }))
      .toBe('Searching for geometry');
    expect(toolActiveStep({ toolName: 'find_similar_problems', phase: 'start', input: { query: 'triangles' } }))
      .toBe('Looking for problems like triangles');
    expect(toolActiveStep({ toolName: 'web_search', phase: 'start', input: {} }))
      .toBe('Searching for sources');
    expect(toolActiveStep({ toolName: 'get_problem', phase: 'start', input: { reference: 'NW-0001' } }))
      .toBe('');
  });
});
