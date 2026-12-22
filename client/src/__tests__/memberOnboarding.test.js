import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MEMBER_ONBOARDING,
  MAX_WELCOME_MESSAGE,
  announcementStorageKey,
  defaultHomePath,
  normalizeMemberOnboarding,
  readMemberOnboarding,
  signedInLandingPath,
  welcomeStorageKey,
} from '../v2/memberOnboarding.js';

describe('member onboarding settings', () => {
  it('returns free defaults when nothing is saved', () => {
    expect(normalizeMemberOnboarding(undefined)).toEqual(DEFAULT_MEMBER_ONBOARDING);
    expect(readMemberOnboarding(undefined)).toEqual(DEFAULT_MEMBER_ONBOARDING);
  });

  it('trims and caps the welcome message', () => {
    const long = `  ${'x'.repeat(MAX_WELCOME_MESSAGE + 50)}  `;
    const next = normalizeMemberOnboarding({ welcomeMessage: long });
    expect(next.welcomeMessage).toHaveLength(MAX_WELCOME_MESSAGE);
    expect(next.welcomeMessage.startsWith('x')).toBe(true);
  });

  it('turns an announcement into a stable dismissible object', () => {
    const first = normalizeMemberOnboarding({ announcement: { message: '  Contest Saturday.  ' } });
    const second = normalizeMemberOnboarding({ announcement: { message: 'Contest Saturday.' } });
    expect(first.announcement.message).toBe('Contest Saturday.');
    expect(first.announcement.id).toBe(second.announcement.id);
    expect(normalizeMemberOnboarding({ announcement: '   ' }).announcement).toBeNull();
  });

  it('falls back to Home for an unknown landing view', () => {
    expect(normalizeMemberOnboarding({ defaultHome: 'somewhere' }).defaultHome).toBe('home');
    expect(defaultHomePath({ settings: { memberOnboarding: { defaultHome: 'exams' } } })).toBe('/exams');
    expect(defaultHomePath({ settings: { memberOnboarding: { defaultHome: 'inventory' } } })).toBe('/inventory');
    expect(signedInLandingPath({ ownerMode: true })).toBe('/prose-owner');
    expect(
      signedInLandingPath({
        organization: { settings: { memberOnboarding: { defaultHome: 'exams' } } },
      })
    ).toBe('/exams');
  });

  it('keys dismissals by workspace and content', () => {
    expect(welcomeStorageKey('org-1', 'Hello')).toBe(welcomeStorageKey('org-1', 'Hello'));
    expect(welcomeStorageKey('org-1', 'Hello')).not.toBe(welcomeStorageKey('org-2', 'Hello'));
    expect(announcementStorageKey('org-1', 'a1')).toBe('prose:member-onboarding:announcement:org-1:a1');
  });
});
