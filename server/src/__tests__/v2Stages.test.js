import { describe, it, expect } from 'vitest';
import { toUiStage, toDbStage } from '../lib/v2/stages.js';

describe('v2 stages', () => {
  it('maps NeedsFix', () => {
    expect(toUiStage('NeedsFix')).toBe('Needs a fix');
    expect(toDbStage('Needs a fix')).toBe('NeedsFix');
  });
});
