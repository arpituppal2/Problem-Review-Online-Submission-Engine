import { projectReviewerIdentity } from './reviewerPrivacy.js';
import { reviewCommentText } from './reviewText.js';
import {
  encryptedNullableWrite,
  encryptedWrite,
  isErasedEmail,
  readEncrypted,
  decryptPinnedContent,
  maskedEncrypted,
} from './security.js';

// E4: generic secure-record factory. Replaces the 10 hand-rolled
// encrypt-at-write / decrypt-at-read pairs with declarative field specs:
//   { field: 'latex' }                  → encryptedWrite, read fallback ''
//   { field: 'description', nullable: true } → encryptedNullableWrite, fallback null
//   { field: 'email', mask: true }      → email-style: plaintext masked when encrypted
// Every new secure model declares fields instead of copying a pair.

const fieldDefault = (spec) => (spec.nullable ? null : '');

const buildSecureData = (fields, values) => {
  const out = {};
  for (const spec of fields) {
    const value = values[spec.field];
    if (value === undefined) continue;
    if (spec.mask) {
      const secure = encryptedWrite(value);
      out[spec.field] = secure.plaintext === value ? value : maskedEncrypted;
      out[`${spec.field}Ciphertext`] = secure.ciphertext;
    } else if (spec.nullable) {
      const secure = encryptedNullableWrite(value);
      out[spec.field] = secure.plaintext;
      out[`${spec.field}Ciphertext`] = secure.ciphertext;
    } else {
      const secure = encryptedWrite(value ?? '');
      out[spec.field] = secure.plaintext;
      out[`${spec.field}Ciphertext`] = secure.ciphertext;
    }
  }
  return out;
};

// Pending-deletion and purged accounts are not workspace teammates. This is
// intentionally separate from `disabled`, which can also mean a manager-set
// suspension that still belongs in the roster.
export const isActiveAccount = (user) =>
  !user?.accountDeletionStatus || user.accountDeletionStatus === 'active';

const PLACEHOLDER = '__encrypted__';

// If decryption fails and the plaintext field is the placeholder, return
// the fallback instead of leaking "__encrypted__" to the client.
const safeReadEncrypted = (record, field, cipherField, fallback) => {
  const decrypted = readEncrypted(record, field, cipherField, fallback);
  if (decrypted === PLACEHOLDER) return fallback;
  return decrypted;
};

const buildSerialize =
  (fields, { strip = [], extra } = {}) =>
  (record, options = {}) => {
    if (!record) return record;
    const safe = { ...record };
    for (const spec of fields) {
      safe[spec.field] = safeReadEncrypted(record, spec.field, `${spec.field}Ciphertext`, fieldDefault(spec));
    }
    for (const spec of fields) delete safe[`${spec.field}Ciphertext`];
    for (const key of strip) delete safe[key];
    return extra ? extra(safe, record, options) : safe;
  };

export const createSecureRecord = ({ fields, strip = [], extra }) => ({
  secureData: (values) => {
    // Single-field records keep the legacy bare-value API
    // (examCommentSecureData('text'), supportMessageSecureData('text')).
    if (values === undefined || values === null || typeof values !== 'object' || Array.isArray(values)) {
      values = fields.length === 1 ? { [fields[0].field]: values } : {};
    }
    return buildSecureData(fields, values);
  },
  serialize: buildSerialize(fields, { strip, extra }),
});

// ── User ────────────────────────────────────────────────────────────────
export const { secureData: userSecureData, serialize: serializeUser } = createSecureRecord({
  fields: [
    { field: 'email', mask: true },
    { field: 'firstName' },
    { field: 'lastName' },
    { field: 'mathExp' },
  ],
  strip: [
    'password',
    'passwordVersion',
    'sessionVersion',
    'emailHash',
    'activeOrganizationId',
    'activeOrganization',
    'organizationMemberships',
    'emailVerificationCodeHash',
    'emailVerificationCodeExpiresAt',
  ],
  // A deleted account keeps its row so the work it authored still has an
  // author, but it is nobody: every consumer renders "Deleted user" and hides
  // member actions instead of treating it as a live teammate.
  extra: (safe) => ({ ...safe, isErased: isErasedEmail(safe.email) }),
});

// ── Problem ─────────────────────────────────────────────────────────────
export const { secureData: problemSecureData, serialize: serializeProblem } = createSecureRecord({
  fields: [
    { field: 'latex' },
    { field: 'solution' },
    { field: 'answer' },
    { field: 'notes' },
    { field: 'sourceNotes' },
  ],
  // Hidden technique tags and background audit state are private. They must
  // never reach the public problem API or another member's browser.
  strip: ['hiddenTags', 'scoutChecked', 'scoutCheckedAt', 'scoutContentHash'],
  extra: (safe, record, options = {}) => {
    if (safe.author) safe.author = serializeUser(safe.author);
    if (Array.isArray(safe.feedbacks)) {
      safe.feedbacks = safe.feedbacks.map((feedback) => serializeFeedback(feedback, options));
    }
    const diff = safe.difficulty ?? safe.quality;
    if (diff !== undefined) {
      safe.difficulty = diff;
      safe.quality = diff;
    }
    return safe;
  },
});

// ── Feedback ────────────────────────────────────────────────────────────
export const { secureData: feedbackSecureData, serialize: serializeFeedback } = createSecureRecord({
  fields: [
    { field: 'answer' },
    { field: 'work' },
    { field: 'feedback' },
    { field: 'authorReply', nullable: true },
    { field: 'previousComment', nullable: true },
  ],
  extra: (safe, record, options = {}) => {
    if (typeof safe.feedback === 'string') safe.feedback = reviewCommentText(safe.feedback);
    if (typeof safe.previousComment === 'string') {
      safe.previousComment = reviewCommentText(safe.previousComment);
    }
    if (safe.user) safe.user = serializeUser(safe.user);
    if (safe.problem) safe.problem = serializeProblem(safe.problem, options);
    return projectReviewerIdentity(safe, {
      viewerId: options.viewerId,
      keepCreatedAt: true,
    });
  },
});

// ── Exam ────────────────────────────────────────────────────────────────
export const { secureData: examSecureData, serialize: serializeExam } = createSecureRecord({
  fields: [
    { field: 'competition' },
    { field: 'name' },
    { field: 'description', nullable: true },
    { field: 'testsolvePassword', nullable: true },
  ],
  extra: (safe, test, options) => {
    if (!options.includeTestsolvePassword) {
      delete safe.testsolvePassword;
      delete safe.testsolvePasswordCiphertext;
    }
    if (safe.author) safe.author = serializeUser(safe.author);
    if (safe.lead) safe.lead = serializeUser(safe.lead);
    if (Array.isArray(safe.leads)) safe.leads = safe.leads.map(serializeUser);
    if (safe.tournament) safe.tournament = serializeTournament(safe.tournament);
    if (Array.isArray(safe.problems)) {
      safe.problems = safe.problems.map((problem) => serializeProblem(problem, options));
    }
    if (Array.isArray(safe.examProblemAssignments)) {
      safe.examProblemAssignments = safe.examProblemAssignments.map((a) => ({
        ...a,
        problem: a.problem ? serializeProblem(a.problem, options) : a.problem,
        pinnedContent: a.pinnedContent ? decryptPinnedContent(a.pinnedContent) : a.pinnedContent,
      }));
    }
    if (Array.isArray(safe.comments)) safe.comments = safe.comments.map(serializeExamComment);
    // Sharing and external-review metadata are additive JSON columns. Never
    // let a normal exam read carry a storage key, a link token hash, an access
    // code hash, or other testers' responses.
    if (Array.isArray(safe.assets)) {
      safe.assets = safe.assets.map(({ key, ...asset }) => asset);
    }
    if (safe.externalTestsolve && typeof safe.externalTestsolve === 'object') {
      const publicLink = { ...safe.externalTestsolve };
      delete publicLink.tokenHash;
      delete publicLink.accessCodeHash;
      safe.externalTestsolve = publicLink;
    }
    delete safe.externalAttempts;
    return safe;
  },
});

// ── Tournament ──────────────────────────────────────────────────────────
export const { secureData: tournamentSecureData, serialize: serializeTournament } = createSecureRecord({
  fields: [{ field: 'name' }, { field: 'description', nullable: true }],
  extra: (safe) => {
    if (Array.isArray(safe.rounds)) {
      safe.rounds = safe.rounds.map((round) => ({
        ...round,
        name: safeReadEncrypted(round, 'name', 'nameCiphertext', ''),
        nameCiphertext: undefined,
      }));
    }
    return safe;
  },
});

// ── Review attempt ──────────────────────────────────────────────────────
export const { secureData: reviewAttemptSecureData, serialize: serializeReviewAttempt } =
  createSecureRecord({
    fields: [
      { field: 'work' },
      { field: 'answer' },
      { field: 'summary' },
      { field: 'appealReason', nullable: true },
    ],
    extra: (safe, record, options = {}) => {
      if (safe.user) safe.user = serializeUser(safe.user);
      if (safe.reviewer) safe.reviewer = serializeUser(safe.reviewer);
      return projectReviewerIdentity(safe, { viewerId: options.viewerId });
    },
  });

// ── Exam comment ────────────────────────────────────────────────────────
export const { secureData: examCommentSecureData, serialize: serializeExamComment } = createSecureRecord({
  fields: [{ field: 'body' }],
  extra: (safe) => {
    if (safe.user) safe.user = serializeUser(safe.user);
    return safe;
  },
});

// ── Support ticket ──────────────────────────────────────────────────────
export const { secureData: supportTicketSecureData, serialize: serializeSupportTicket } = createSecureRecord({
  fields: [{ field: 'subject' }, { field: 'body' }],
  extra: (safe) => {
    if (safe.user) safe.user = serializeUser(safe.user);
    if (Array.isArray(safe.messages)) safe.messages = safe.messages.map(serializeSupportMessage);
    return safe;
  },
});

// ── Support message ─────────────────────────────────────────────────────
export const { secureData: supportMessageSecureData, serialize: serializeSupportMessage } =
  createSecureRecord({
    fields: [{ field: 'body' }],
    extra: (safe) => {
      if (safe.author) safe.author = serializeUser(safe.author);
      return safe;
    },
  });

// ── Testsolve response ──────────────────────────────────────────────────
export const { secureData: testsolveResponseSecureData, serialize: serializeExamsolveResponse } =
  createSecureRecord({
    fields: [{ field: 'answer' }, { field: 'workArea' }, { field: 'comment' }],
  });

// ── Testsolve overall ───────────────────────────────────────────────────
export const { secureData: testsolveOverallSecureData, serialize: serializeExamsolveOverall } =
  createSecureRecord({
    fields: [
      { field: 'generalComments' },
      { field: 'difficultyNotes' },
      { field: 'techniqueNotes' },
      { field: 'reworkNotes' },
    ],
  });
