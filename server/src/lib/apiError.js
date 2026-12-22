// DX6: structured error envelope. Every server response that fails returns
// { error: { code, message, details?, requestId? } } — never a bare string.
//   code:     stable machine-readable code (e.g. 'ADMIN_FETCH_FAILED')
//   message:  human-readable description
//   details:  optional extra context (field errors, ids, causes)
//   requestId: from DX8, correlates the client error to server logs
import { captureServerError } from './sentry.js';

export const sendError = (
  res,
  status = 500,
  code = 'INTERNAL_ERROR',
  message = 'Something went wrong.',
  details
) => {
  const payload = { error: { code, message } };
  if (details !== undefined) payload.error.details = details;
  const rid = res.locals?.requestId;
  if (rid) payload.error.requestId = rid;
  // Every 5xx funnels through here — report it to Sentry (no-op without a
  // SENTRY_DSN) so a 5xx-rate-spike alert rule has real signal.
  captureServerError(status, code, message, details, rid);
  return res.status(status).json(payload);
};

export const badRequest = (res, code, message, details) => sendError(res, 400, code, message, details);
export const notFound = (res, code, message, details) => sendError(res, 404, code, message, details);
export const forbidden = (res, code, message, details) => sendError(res, 403, code, message, details);
