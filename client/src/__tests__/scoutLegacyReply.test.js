import { describe, expect, it } from 'vitest';
import {
  LEGACY_SCOUT_REPLY_NOTICE,
  cleanLegacyScoutTrace,
  repairLegacyScoutReply,
} from '../v2/scout/legacyScoutReply.js';

const legacyReply = [
  '**New problem idea**',
  '',
  '{"ideas":[{"title":"Sum of Unit Digits","statement":"Let $S$ be the set of positive integers $n$ with $1 \\le n \\le 9$.","solution":"Use $n \\equiv 2 \\pmod 3$.","answer":"12","whatIsNew":"A smaller digit sum."}]}',
  '',
  '**What is new:** A smaller digit sum.',
  '',
  '**Collision check:** Found 1 overlap.',
].join('\n');

describe('legacy Scout reply repair', () => {
  it('replaces a saved raw ideation reply with the notice', () => {
    expect(repairLegacyScoutReply(legacyReply)).toEqual({
      content: LEGACY_SCOUT_REPLY_NOTICE,
      repaired: true,
    });
  });

  it('also replaces a fenced legacy ideation reply with the old formatter markers', () => {
    const fencedLegacy = [
      '**New problem idea**',
      '',
      '```json',
      '{"ideas":[{"title":"Sum of Unit Digits","statement":"Let $S$ be the set of integers.","solution":"Use $n \\equiv 2 \\pmod 3$."}]}',
      '```',
      '',
      '**Collision check:** Found 1 overlap.',
    ].join('\n');
    expect(repairLegacyScoutReply(fencedLegacy)).toEqual({
      content: LEGACY_SCOUT_REPLY_NOTICE,
      repaired: true,
    });
  });

  it('keeps normal replies and fenced JSON examples', () => {
    expect(repairLegacyScoutReply('Here is a normal answer.')).toBeNull();
    const example = [
      'Example payload:',
      '```json',
      '{"ideas":[{"title":"Example","statement":"Find x.","solution":"x = 1."}]}',
      '```',
    ].join('\n');
    expect(repairLegacyScoutReply(example)).toBeNull();
    expect(
      repairLegacyScoutReply('The JSON example {"ideas":[{"statement":"Find x.","solution":"x = 1."}]} explains the shape.')
    ).toBeNull();
    expect(repairLegacyScoutReply('{"ideas":[{"title":"Direct","statement":"Find x.","solution":"x = 1."}]}')).toEqual({
      content: LEGACY_SCOUT_REPLY_NOTICE,
      repaired: true,
    });
    const answerWithCode = [
      'Here is how the JSON payload is shaped:',
      '```json',
      '{"ideas":[{"title":"Example","statement":"Find x.","solution":"x = 1."}]}',
      '```',
      'The fields describe an idea.',
    ].join('\n');
    expect(repairLegacyScoutReply(answerWithCode)).toBeNull();
  });

  it('drops the stale collision-check timeline and sources from a repaired reply', () => {
    const trace = {
      turnId: 'turn-1',
      timeline: [{ kind: 'tool', toolName: 'find_similar_problems', phase: 'end' }],
      sources: [{ label: 'Workspace problem', path: '/problem/p1' }],
    };
    expect(cleanLegacyScoutTrace(trace)).toEqual({ turnId: 'turn-1' });
    expect(cleanLegacyScoutTrace(null)).toBeNull();
  });
});
