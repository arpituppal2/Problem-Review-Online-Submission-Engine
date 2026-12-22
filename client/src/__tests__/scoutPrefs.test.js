import { describe, expect, it } from 'vitest';
import {
  SCOUT_UI_ENABLED,
  scoutEnabledFromPreferences,
  scoutEnabledForUser,
  scoutUiEnabled,
} from '../utils/scoutPrefs';

describe('Scout UI gate', () => {
  it('enables the build switch and turns Scout on unless the preference says false', () => {
    expect(SCOUT_UI_ENABLED).toBe(true);
    expect(scoutUiEnabled()).toBe(true);
    expect(scoutEnabledFromPreferences(undefined)).toBe(true);
    expect(scoutEnabledFromPreferences({})).toBe(true);
    expect(scoutEnabledFromPreferences({ scoutEnabled: true })).toBe(true);
    expect(scoutEnabledFromPreferences({ scoutEnabled: 'true' })).toBe(true);
    expect(scoutEnabledFromPreferences({ scoutEnabled: false })).toBe(false);
  });

  it('ignores workspace and role flags and follows only the account switch', () => {
    const user = { preferences: {} };
    expect(scoutEnabledForUser(user)).toBe(true);
    expect(scoutEnabledForUser({ ...user, scoutEnabled: true })).toBe(true);
    expect(scoutEnabledForUser({ ...user, scoutWorkspaceEnabled: false })).toBe(true);
    expect(scoutEnabledForUser({ ...user, scoutRoleAllowed: false })).toBe(true);
    expect(scoutEnabledForUser({ ...user, scoutEnabled: false })).toBe(false);
    expect(scoutEnabledForUser({ ...user, preferences: { scoutEnabled: false } })).toBe(false);
    expect(scoutEnabledForUser(null)).toBe(false);
  });
});
