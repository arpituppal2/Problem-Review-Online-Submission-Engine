import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import bcrypt from 'bcryptjs';

const { state, db, audit, sendTransactionalEmail } = vi.hoisted(() => {
  const state = {
    reset: null,
    user: null,
    organization: null,
    membershipStatus: 'approved',
  };
  const audit = vi.fn(async () => {});
  const sendTransactionalEmail = vi.fn(async () => true);
  const row = () => ({
    ...state.reset,
    targetUser: { ...state.user },
    organization: { ...state.organization },
  });
  const db = {
    passwordReset: {
      findUnique: vi.fn(async ({ where }) => {
        if (where?.tokenHash && where.tokenHash !== state.reset?.tokenHash) return null;
        if (where?.resetSessionHash && where.resetSessionHash !== state.reset?.resetSessionHash) return null;
        return state.reset ? row() : null;
      }),
      update: vi.fn(async ({ data }) => {
        Object.assign(state.reset, data);
        return row();
      }),
      updateMany: vi.fn(async ({ where, data }) => {
        const current = state.reset;
        if (!current || current.id !== where.id) return { count: 0 };
        if (where.flowType && current.flowType !== where.flowType) return { count: 0 };
        if (where.tokenHash && current.tokenHash !== where.tokenHash) return { count: 0 };
        if (where.resetSessionHash && current.resetSessionHash !== where.resetSessionHash) return { count: 0 };
        if (where.recoveryOtpHash && current.recoveryOtpHash !== where.recoveryOtpHash) return { count: 0 };
        if (where.isUsed !== undefined && current.isUsed !== where.isUsed) return { count: 0 };
        if (where.completedAt === null && current.completedAt !== null) return { count: 0 };
        if (where.expiresAt?.gt && current.expiresAt <= where.expiresAt.gt) return { count: 0 };
        if (where.recoveryOtpExpiresAt?.gt && current.recoveryOtpExpiresAt <= where.recoveryOtpExpiresAt.gt) {
          return { count: 0 };
        }
        if (where.recoveryOtpAttempts?.lt && current.recoveryOtpAttempts >= where.recoveryOtpAttempts.lt) {
          return { count: 0 };
        }
        if (where.recoveryVerifiedAt?.gte && current.recoveryVerifiedAt < where.recoveryVerifiedAt.gte) {
          return { count: 0 };
        }
        for (const [key, value] of Object.entries(data)) {
          current[key] = value?.increment !== undefined ? current[key] + value.increment : value;
        }
        return { count: 1 };
      }),
    },
    organizationMembership: {
      findUnique: vi.fn(async () => ({ status: state.membershipStatus })),
    },
    organization: {
      findUnique: vi.fn(async ({ where }) =>
        where?.id === state.organization?.id ? { ...state.organization } : null,
      ),
      update: vi.fn(async ({ data }) => {
        Object.assign(state.organization, data);
        return { ...state.organization };
      }),
    },
    user: {
      findUnique: vi.fn(async ({ where }) =>
        where?.id === state.user?.id ? { ...state.user } : null,
      ),
      update: vi.fn(async ({ data }) => {
        for (const [key, value] of Object.entries(data)) {
          state.user[key] = value?.increment !== undefined ? state.user[key] + value.increment : value;
        }
        return { ...state.user };
      }),
    },
    passkeyCredential: {
      deleteMany: vi.fn(async () => ({ count: 2 })),
    },
    $transaction: vi.fn(async (callback) => callback(db)),
  };
  return { state, db, audit, sendTransactionalEmail };
});

vi.mock('../lib/db.js', () => ({ default: db, privilegedDb: db }));
vi.mock('../lib/mail.js', () => ({
  mailConfigured: () => true,
  sendTransactionalEmail,
}));
vi.mock('../lib/supabase.js', () => ({
  ensureSupabaseIdentity: vi.fn(async () => true),
  supabaseConfigured: () => false,
  updateSupabasePassword: vi.fn(async () => true),
}));
vi.mock('../lib/security.js', () => ({
  emailIdentityFilters: (email) => [{ email }],
  normalizeEmail: (email) => String(email || '').trim().toLowerCase(),
  normalizeTournamentCode: (code) => String(code || '').trim().toUpperCase(),
  passwordInput: (password) => password,
  readEncrypted: (record, field, _cipherField, fallback) => record?.[field] || fallback,
  shouldUsePepperedPasswords: () => false,
}));
vi.mock('../lib/tournamentCodes.js', () => ({
  availableTournamentCodeHash: vi.fn(async (_prisma, code) => `team-hash:${code}`),
  settingsWithTournamentCode: (settings, code) => ({ ...settings, teamCodeCiphertext: `encrypted:${code}` }),
}));
vi.mock('../lib/passwordResets.js', () => ({
  createRawResetToken: () => 'verified-session-token',
  hashResetToken: (token) => `hash:${token}`,
  requestIp: () => '127.0.0.1',
  requestSessionHash: () => null,
  writeSecurityAudit: audit,
}));

import { hashOtp, OTP_TTL_MS, verifyOtp } from '../lib/otp.js';
import recoveryRouter from '../routes/auth/ownerAccountRecovery.js';
import { sendTransactionalEmail as sendEmail } from '../lib/mail.js';

const LINK_TOKEN = 'owner-link-token';
const app = express().use(express.json()).use('/api/auth', recoveryRouter);
const inspectLink = () => request(app).post('/api/auth/account-recovery/inspect').send({ token: LINK_TOKEN });

beforeEach(() => {
  vi.clearAllMocks();
  state.user = {
    id: 'member-1',
    email: 'member@example.org',
    emailCiphertext: null,
    emailHash: null,
    supabaseUserId: null,
    disabled: false,
    accountDeletionStatus: 'active',
    password: 'old-password-hash',
    passwordVersion: 1,
    sessionVersion: 4,
  };
  state.organization = {
    id: 'workspace-1',
    name: 'LAMT Practice',
    deletionStatus: 'active',
    tournamentCodeHash: 'old-team-hash',
    inviteCode: 'old-legacy-code',
    settings: { teamCodeCiphertext: 'encrypted:OLDTEAM', billing: { planId: 'pro', trialEndsAt: 'unchanged' } },
  };
  state.membershipStatus = 'approved';
  state.reset = {
    id: 'reset-1',
    tokenHash: `hash:${LINK_TOKEN}`,
    resetSessionHash: null,
    targetUserId: state.user.id,
    organizationId: state.organization.id,
    generatedById: 'owner-1',
    flowType: 'owner_account_recovery',
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    isUsed: false,
    usedAt: null,
    completedAt: null,
    recoveryOtpHash: null,
    recoveryOtpExpiresAt: null,
    recoveryOtpAttempts: 0,
    recoveryVerifiedAt: null,
  };
  sendEmail.mockResolvedValue(true);
});

describe('owner-issued account recovery routes', () => {
  it('inspects a link without consuming it and rejects an unapproved member', async () => {
    const valid = await inspectLink();
    expect(valid.status).toBe(200);
    expect(valid.body).toMatchObject({ valid: true, workspaceName: 'LAMT Practice' });
    expect(valid.body.emailHint).not.toContain('member@example.org');
    expect(state.reset.isUsed).toBe(false);
    expect(state.reset.completedAt).toBeNull();

    state.membershipStatus = 'pending';
    const pending = await inspectLink();
    expect(pending.status).toBe(400);
    expect(pending.body.error.code).toBe('INVALID_RECOVERY_LINK');
  });

  it('sends a hashed six-digit code to the registered email and requires it before issuing a session', async () => {
    const sent = await request(app)
      .post('/api/auth/account-recovery/request-code')
      .send({ token: LINK_TOKEN });
    expect(sent.status).toBe(200);
    expect(sent.body.sent).toBe(true);
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'member@example.org' }));
    const email = sendEmail.mock.calls[0][0];
    const code = email.text.match(/code is (\d{6})/)[1];
    expect(state.reset.recoveryOtpHash).toBe(hashOtp(code));
    expect(state.reset.recoveryOtpExpiresAt.getTime()).toBeGreaterThan(Date.now() + OTP_TTL_MS - 5000);
    expect(JSON.stringify(state.reset)).not.toContain(code);

    const wrong = await request(app)
      .post('/api/auth/account-recovery/verify-code')
      .send({ token: LINK_TOKEN, code: '000000' });
    expect(wrong.status).toBe(400);
    expect(state.reset.recoveryOtpAttempts).toBe(1);

    const verified = await request(app)
      .post('/api/auth/account-recovery/verify-code')
      .send({ token: LINK_TOKEN, code });
    expect(verified.status).toBe(200);
    expect(verified.body.recoverySessionToken).toBe('verified-session-token');
    expect(state.reset.recoveryOtpHash).toBeNull();
    expect(state.reset.isUsed).toBe(false);
    expect(verifyOtp(code, state.reset.recoveryOtpHash)).toBe(false);
  });

  it('changes credentials and the shared team code once, revoking sessions and passkeys', async () => {
    const sent = await request(app)
      .post('/api/auth/account-recovery/request-code')
      .send({ token: LINK_TOKEN });
    const code = sendEmail.mock.calls[0][0].text.match(/code is (\d{6})/)[1];
    const verified = await request(app)
      .post('/api/auth/account-recovery/verify-code')
      .send({ token: LINK_TOKEN, code });
    expect(sent.status).toBe(200);
    expect(verified.status).toBe(200);

    const completed = await request(app)
      .post('/api/auth/account-recovery/complete')
      .send({
        recoverySessionToken: verified.body.recoverySessionToken,
        newPassword: 'new-password-42',
        confirmPassword: 'new-password-42',
        teamCode: 'NEWTEAM42',
        confirmTeamCode: 'NEWTEAM42',
      });

    expect(completed.status).toBe(200);
    expect(completed.body.message).toContain('shared team code');
    expect(await bcrypt.compare('new-password-42', state.user.password)).toBe(true);
    expect(state.user.sessionVersion).toBe(5);
    expect(state.user.passwordVersion).toBe(1);
    expect(db.passkeyCredential.deleteMany).toHaveBeenCalledWith({ where: { userId: 'member-1' } });
    expect(state.organization).toMatchObject({
      tournamentCodeHash: 'team-hash:NEWTEAM42',
      inviteCode: null,
      settings: {
        teamCodeCiphertext: 'encrypted:NEWTEAM42',
        billing: { planId: 'pro', trialEndsAt: 'unchanged' },
      },
    });
    expect(state.reset.isUsed).toBe(true);
    expect(state.reset.resetSessionHash).toBeNull();
    expect(audit).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ eventType: 'owner_account_recovery.completed' }),
    );
    expect(JSON.stringify(audit.mock.calls)).not.toContain('new-password-42');
    expect(JSON.stringify(audit.mock.calls)).not.toContain('NEWTEAM42');

    const replay = await request(app)
      .post('/api/auth/account-recovery/complete')
      .send({
        recoverySessionToken: verified.body.recoverySessionToken,
        newPassword: 'another-password-43',
        confirmPassword: 'another-password-43',
        teamCode: 'OTHERTEAM42',
        confirmTeamCode: 'OTHERTEAM42',
      });
    expect(replay.status).toBe(400);
    expect(await bcrypt.compare('new-password-42', state.user.password)).toBe(true);
  });
});
