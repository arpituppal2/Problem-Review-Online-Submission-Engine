export const SCOUT_MESSAGE_LIMIT = 4000;
export const SCOUT_COUNTER_VISIBLE_WITHIN = 200;
export const SCOUT_MESSAGE_LIMIT_ERROR =
  'Scout accepts up to 4,000 characters per message, including an attached file.';

/** Remaining-character state shared by the composer and both edit fields. */
export function scoutMessageLimitState(length = 0) {
  const numeric = Number(length);
  const count = Number.isFinite(numeric) ? Math.max(0, Math.floor(numeric)) : 0;
  const remaining = SCOUT_MESSAGE_LIMIT - count;
  return {
    count,
    remaining,
    visible: remaining <= SCOUT_COUNTER_VISIBLE_WITHIN,
    over: remaining < 0,
    overBy: Math.max(0, -remaining),
  };
}
