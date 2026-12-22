// Shared Scout message ceiling used by the live and demo routes.
export const SCOUT_MAX_MESSAGE = 4000;
export const SCOUT_MESSAGE_TOO_LONG_ERROR = `Scout accepts up to ${SCOUT_MAX_MESSAGE.toLocaleString('en-US')} characters per message, including an attached file.`;
