// Pure signup-flow helpers (no React, no network).
//
// The signup rail was distilled to workspace → account → verify; the
// pains/scale quiz moved to a post-activation survey shown after first
// workspace entry. This module keeps the trial mapping in one place so the
// rail (preselect) and the survey (recommendation) agree, and so the client
// can never send a trialPlan value the server would clamp differently (see
// signupTrialBillingSettings in server/src/lib/billing.js: unknown input
// falls back to Regional 30d).

export const SIGNUP_TRIAL_IDS = ['hobbyist', 'max'];

export const TRIALS = [
  {
    id: 'max',
    name: 'Consortium',
    days: 14,
    blurb: 'Full power: every seat, every exam, the whole operating desk.',
  },
  {
    id: 'hobbyist',
    name: 'Regional',
    days: 30,
    blurb: 'A full month to run one competition cycle end to end.',
  },
];

// Post-activation survey content (moved out of the signup rail so creating
// a workspace never waits on it).
export const PAINS = [
  { id: 'leaks', label: 'Leaked problems', hint: 'Packets escaping through Drive links and screenshots' },
  { id: 'graduation', label: 'Losing work at graduation', hint: 'Problem banks walking out with seniors' },
  { id: 'review', label: 'Review chaos', hint: 'Feedback scattered across Discord and comments' },
  { id: 'drift', label: 'Version drift', hint: 'Nobody knows which draft is current' },
  { id: 'printing', label: 'Printing pain', hint: 'Booklet assembly and PDFs eat weekends' },
  { id: 'time', label: 'Time sink', hint: 'Hundreds of organizer-hours per cycle' },
];

export const HOURS_OPTIONS = [
  { id: 'light', label: 'Under 100 hours', heavy: false },
  { id: 'steady', label: '100–400 hours', heavy: false },
  { id: 'heavy', label: '400–1,000 hours', heavy: true },
  { id: 'massive', label: 'Over 1,000 hours', heavy: true },
];

// Client mirror of the server clamp: only the two signup pairs survive,
// anything else is Regional. Case-insensitive like the server.
export const clampSignupTrialPlan = (value) =>
  String(value || '').toLowerCase() === 'max' ? 'max' : 'hobbyist';

// Trial preselect from `?plan=`: only exact trial-plan ids preselect, so a
// pricing-tier id (invitational/pro) or junk never smuggles a bogus trial
// into the create request. Returns null when there is no preselect and the
// caller should use the default.
export const preselectTrialFromPlanParam = (planParam) => {
  const key = String(planParam || '').toLowerCase();
  if (key === 'max' || key === 'hobbyist') return key;
  return null;
};

// Quiz → trial recommendation (preserved from the old rail's
// recommendedTrial memo): heavy load or a leak history points at Consortium
// 14d, everything else starts Regional 30d. Used by the post-activation
// survey to tailor upgrade guidance.
export const recommendTrial = ({ writers, hoursId, hadLeak } = {}) => {
  const writersNum = parseInt(writers, 10);
  const heavyHours = HOURS_OPTIONS.some((o) => o.id === hoursId && o.heavy);
  if (hadLeak === true || heavyHours || (Number.isFinite(writersNum) && writersNum >= 20)) {
    return 'max';
  }
  return 'hobbyist';
};

export const trialById = (id) => TRIALS.find((t) => t.id === id) || TRIALS[1];
