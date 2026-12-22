// Team-code error classification and response mapping. Pure unit tests (no DB):
// locks down the "is this a duplicate/invalid team code" logic used by the
// org-creation and team-code-change flows (auth-relevant).

import { describe, it, expect } from 'vitest';
import {
  isTournamentCodeUniquenessError,
  sendTournamentCodeError,
  settingsWithTournamentCode,
  readTournamentCodeFromSettings,
} from '../lib/tournamentCodes.js';
import { tournamentCodeHash } from '../lib/security.js';

const captureRes = () => {
  const calls = [];
  const res = {
    locals: {},
    status: (code) => ({
      json: (payload) => {
        calls.push({ code, payload });
        return payload;
      },
    }),
  };
  return { res, calls };
};

describe('isTournamentCodeUniquenessError', () => {
  it('recognizes the public team-code error codes', () => {
    expect(isTournamentCodeUniquenessError({ publicCode: 'TOURNAMENT_CODE_UNAVAILABLE' })).toBe(true);
    expect(isTournamentCodeUniquenessError({ publicCode: 'TOURNAMENT_CODE_INVALID' })).toBe(true);
  });

  it('recognizes a Prisma unique violation on tournamentCodeHash', () => {
    expect(isTournamentCodeUniquenessError({ code: 'P2002', meta: { target: ['tournamentCodeHash'] } })).toBe(
      true
    );
    expect(
      isTournamentCodeUniquenessError({ code: 'P2002', meta: { target: ['tournamentCodeHash', 'slug'] } })
    ).toBe(true);
  });

  it('ignores unique violations on other fields', () => {
    expect(isTournamentCodeUniquenessError({ code: 'P2002', meta: { target: ['slug'] } })).toBe(false);
  });

  it('returns false for unrelated or null errors', () => {
    expect(isTournamentCodeUniquenessError(null)).toBe(false);
    expect(isTournamentCodeUniquenessError({ code: 'P2003' })).toBe(false);
    expect(isTournamentCodeUniquenessError(new Error('boom'))).toBe(false);
  });
});

describe('sendTournamentCodeError', () => {
  it('sends 400 for an invalid code and reports handled', () => {
    const { res, calls } = captureRes();
    const handled = sendTournamentCodeError(res, {
      publicCode: 'TOURNAMENT_CODE_INVALID',
      statusCode: 400,
      message: 'Team code must be at least 6 characters.',
    });
    expect(handled).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].code).toBe(400);
    expect(calls[0].payload.error.code).toBe('TOURNAMENT_CODE_INVALID');
  });

  it('sends 409 for an unavailable code and reports handled', () => {
    const { res, calls } = captureRes();
    const handled = sendTournamentCodeError(res, { publicCode: 'TOURNAMENT_CODE_UNAVAILABLE' });
    expect(handled).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].code).toBe(409);
    expect(calls[0].payload.error.code).toBe('TOURNAMENT_CODE_UNAVAILABLE');
  });

  it('sends 409 for a Prisma duplicate and reports handled', () => {
    const { res, calls } = captureRes();
    const handled = sendTournamentCodeError(res, {
      code: 'P2002',
      meta: { target: ['tournamentCodeHash'] },
    });
    expect(handled).toBe(true);
    expect(calls[0].code).toBe(409);
  });

  it('reports unhandled (false) and sends nothing for unrelated errors', () => {
    const { res, calls } = captureRes();
    const handled = sendTournamentCodeError(res, new Error('unrelated'));
    expect(handled).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe('readTournamentCodeFromSettings', () => {
  it('returns empty for a missing organization', () => {
    expect(readTournamentCodeFromSettings(null)).toBe('');
    expect(readTournamentCodeFromSettings(undefined)).toBe('');
  });

  it('returns empty when nothing is stored or derivable', () => {
    expect(readTournamentCodeFromSettings({ settings: {}, inviteCode: '', slug: 'x' })).toBe('');
  });

  it('returns the stored code when the hash vouches for it', () => {
    const organization = {
      tournamentCodeHash: tournamentCodeHash('BRUINSATLAMT'),
      settings: settingsWithTournamentCode({ sharpCorners: true }, 'BRUINSATLAMT'),
    };
    expect(readTournamentCodeFromSettings(organization)).toBe('BRUINSATLAMT');
  });

  it('normalizes case when matching the stored code against the hash', () => {
    const organization = {
      tournamentCodeHash: tournamentCodeHash('mixed-case'),
      settings: settingsWithTournamentCode({}, 'mixed-case'),
    };
    expect(readTournamentCodeFromSettings(organization)).toBe('MIXED-CASE');
  });

  it('never surfaces a display copy the verifier would reject', () => {
    // The regression this guards: an env-seeded boot re-seeded the hash while
    // the settings ciphertext kept the code a manager had rotated to, so the
    // panel advertised a code that login then rejected.
    const organization = {
      tournamentCodeHash: tournamentCodeHash('ENV-SEEDED'),
      inviteCode: 'ROTATED-AWAY',
      settings: settingsWithTournamentCode({}, 'ROTATED-AWAY'),
    };
    expect(readTournamentCodeFromSettings(organization)).toBe('');
  });

  it('only surfaces the env/legacy fallback while the hash still vouches for it', () => {
    const previous = process.env.INVITE_CODE;
    try {
      process.env.INVITE_CODE = 'ENVSEED123';
      expect(
        readTournamentCodeFromSettings({
          settings: {},
          inviteCode: null,
          tournamentCodeHash: tournamentCodeHash('ENVSEED123'),
        })
      ).toBe('ENVSEED123');

      // Once rotated, the stale env value must not come back into view.
      expect(
        readTournamentCodeFromSettings({
          settings: {},
          inviteCode: null,
          tournamentCodeHash: tournamentCodeHash('ROTATED456'),
        })
      ).toBe('');
    } finally {
      if (previous === undefined) delete process.env.INVITE_CODE;
      else process.env.INVITE_CODE = previous;
    }
  });
});
