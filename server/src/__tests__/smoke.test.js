// Smoke test baseline (DX3). Proves the vitest pipeline works end-to-end and
// guards the security primitives every encrypted model depends on.
// Full suite grows in E3 (supertest + Supabase local integration).
import { describe, it, expect } from 'vitest';
import {
  normalizeEmail,
  normalizeDomain,
  normalizeTournamentCode,
  encryptedWrite,
  readEncrypted,
  emailIndex,
  emailIdentityFilters,
  publicEmailPlaceholder,
  domainIndex,
  encryptedJsonWrite,
} from '../lib/security.js';
import { emailAllowedForOrganization } from '../routes/auth.js';
import prisma from '../lib/db.js';

describe('security: normalization (smoke)', () => {
  it('trims and lowercases emails', () => {
    expect(normalizeEmail('  User@Example.COM ')).toBe('user@example.com');
  });

  it('trims, strips leading @, and lowercases domains', () => {
    expect(normalizeDomain('@Example.org')).toBe('example.org');
  });

  it('trims and uppercases tournament codes', () => {
    expect(normalizeTournamentCode('  icmt-2026 ')).toBe('ICMT-2026');
  });
});

describe('security: field encryption round-trip (smoke)', () => {
  it('writes ciphertext and reads it back', () => {
    const written = encryptedWrite('the quick brown fox');
    // With a key present (dev placeholders qualify), plaintext is a placeholder
    expect(written.plaintext).not.toBe('the quick brown fox');
    expect(written.ciphertext).toMatch(/^enc:v1:/);
    const read = readEncrypted(written, 'plaintext', 'ciphertext');
    expect(read).toBe('the quick brown fox');
  });

  it('produces deterministic keyed email indexes', () => {
    const a = emailIndex('player@example.com');
    const b = emailIndex('PLAYER@example.com');
    const c = emailIndex('other@example.com');
    expect(a).toBe(b); // same normalized email → same index
    expect(a).not.toBe(c); // different email → different index
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('prisma client — model accessor contract (smoke)', () => {
  it('exposes the exam/testsolve models the routes depend on', () => {
    // A past regression referenced non-existent accessors (examProblemAssignment,
    // examsolveSession) that crashed the exam builder and testsolve routes at
    // runtime. Pin the real accessor names so a schema rename can't silently
    // break those routes again.
    for (const name of [
      'examProblem',
      'testsolveSession',
      'testsolveProblemResponse',
      'testsolveOverall',
      'exam',
      'problem',
      'problemRevision',
    ]) {
      expect(prisma[name], `prisma.${name} should exist`).toBeTruthy();
    }
  });

  it('pins the exam foreign-key field name (examId, not testId)', () => {
    // Another past regression used `testId` in Prisma where/data clauses, but
    // every exam-related model names the FK `examId`. Assert the real field
    // names so a rename can't silently break the exam builder, testsolve,
    // official-placement, and exam-comment routes.
    const fieldNames = (model) => Object.keys(prisma[model].fields);
    for (const model of [
      'testsolveSession',
      'officialPlacement',
      'examComment',
      'examProblem',
      'discussionMention',
    ]) {
      expect(fieldNames(model), `${model} should use examId`).toContain('examId');
      expect(fieldNames(model), `${model} should not expose testId`).not.toContain('testId');
    }
  });
});

describe('security: email identity across schema eras (smoke)', () => {
  it('finds a legacy row whose only identity is the plaintext email', () => {
    // The regression this guards: an emailHash-only lookup cannot see a
    // pre-encryption account, so its owner's address reads as free and a
    // second account can be created on it. Every era of the row must match.
    const arms = emailIdentityFilters('legacy@example.edu');
    expect(arms).toContainEqual({ emailHash: emailIndex('legacy@example.edu') });
    expect(arms).toContainEqual({ email: 'legacy@example.edu' });
    expect(arms).toContainEqual({ email: publicEmailPlaceholder('legacy@example.edu') });
  });

  it('covers the university alias pair for both eras', () => {
    const arms = emailIdentityFilters('solver@ucla.edu');
    for (const alias of ['solver@ucla.edu', 'solver@g.ucla.edu']) {
      expect(arms).toContainEqual({ email: alias });
      expect(arms).toContainEqual({ emailHash: emailIndex(alias) });
      expect(arms).toContainEqual({ email: publicEmailPlaceholder(alias) });
    }
  });

  it('never returns an empty filter for any input', () => {
    // An empty OR list would match nothing, turning a lookup into a silent miss.
    for (const input of ['', '   ', 'not-an-email', '  User@Example.COM ']) {
      expect(emailIdentityFilters(input).length).toBeGreaterThan(0);
    }
  });
});

describe('organization email & domain whitelist rules (smoke)', () => {
  it('allows any email when organization has no restrictions configured', () => {
    const org = { allowedEmailDomains: [], allowedEmailDomainHashes: [], customEmailHashes: [] };
    expect(emailAllowedForOrganization(org, 'anyone@usc.edu')).toBe(true);
    expect(emailAllowedForOrganization(org, 'anyone@ucla.edu')).toBe(true);
  });

  it('allows exact domain matches for added domains like usc.edu', () => {
    const domains = ['ucla.edu', 'usc.edu'];
    const hashes = domains.map(domainIndex);
    const org = { allowedEmailDomains: domains, allowedEmailDomainHashes: hashes };
    expect(emailAllowedForOrganization(org, 'student@usc.edu')).toBe(true);
    expect(emailAllowedForOrganization(org, 'student@ucla.edu')).toBe(true);
    expect(emailAllowedForOrganization(org, 'student@stanford.edu')).toBe(false);
  });

  it('allows institutional subdomains (e.g. alumni.usc.edu, student.usc.edu, g.ucla.edu)', () => {
    const domains = ['ucla.edu', 'usc.edu'];
    const hashes = domains.map(domainIndex);
    const org = { allowedEmailDomains: domains, allowedEmailDomainHashes: hashes };
    expect(emailAllowedForOrganization(org, 'yzhang@alumni.usc.edu')).toBe(true);
    expect(emailAllowedForOrganization(org, 'yzhang@student.usc.edu')).toBe(true);
    expect(emailAllowedForOrganization(org, 'yzhang@g.ucla.edu')).toBe(true);
  });

  it('works when allowedEmailDomains is encrypted in ciphertext and plaintext array is empty', () => {
    const domains = ['ucla.edu', 'usc.edu'];
    const encrypted = encryptedJsonWrite(domains);
    const org = {
      allowedEmailDomains: [],
      allowedEmailDomainsCiphertext: encrypted.ciphertext,
      allowedEmailDomainHashes: domains.map(domainIndex),
    };
    expect(emailAllowedForOrganization(org, 'yzhang@usc.edu')).toBe(true);
    expect(emailAllowedForOrganization(org, 'yzhang@alumni.usc.edu')).toBe(true);
    expect(emailAllowedForOrganization(org, 'outsider@other.org')).toBe(false);
  });

  it('allows specific individual emails in customEmails', () => {
    const custom = ['special.guest@usc.edu'];
    const org = {
      allowedEmailDomains: ['ucla.edu'],
      allowedEmailDomainHashes: ['ucla.edu'].map(domainIndex),
      customEmailHashes: custom.map(emailIndex),
      customEmailsCiphertext: encryptedJsonWrite(custom).ciphertext,
    };
    expect(emailAllowedForOrganization(org, 'special.guest@usc.edu')).toBe(true);
    expect(emailAllowedForOrganization(org, 'other@usc.edu')).toBe(false);
  });
});

