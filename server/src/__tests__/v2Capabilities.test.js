import { describe, it, expect } from 'vitest';
import { scoutAccountOptedIn, presetCaps, capsForMembership } from '../lib/v2/capabilities.js';

describe('v2 capabilities', () => {
  it('does not expose Scout as a role capability', () => {
    for (const name of ['Writer', 'Reviewer', 'Director']) {
      expect(presetCaps(name)).not.toHaveProperty('useScout');
    }
  });

  it('keeps Scout on for accounts unless the preference is explicitly false', () => {
    expect(scoutAccountOptedIn(undefined)).toBe(true);
    expect(scoutAccountOptedIn({})).toBe(true);
    expect(scoutAccountOptedIn({ scoutEnabled: true })).toBe(true);
    expect(scoutAccountOptedIn({ scoutEnabled: 'false' })).toBe(true);
    expect(scoutAccountOptedIn({ scoutEnabled: false })).toBe(false);
  });

  it('unknown roles fall back to Writer', () => {
    expect(presetCaps('Nobody')).toEqual(presetCaps('Writer'));
    expect(capsForMembership({ role: 'contributor' })).toEqual(presetCaps('Writer'));
  });
});
