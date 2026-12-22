import crypto from 'node:crypto';

// DX8: request correlation. Every request gets an id, exposed as the
// x-request-id response header, echoed in server log lines, and (after the
// DX6/DX7 envelope) inside error responses — so a client-side error can be
// matched to the exact server log line. Incoming ids are honored for client
// tracing, capped to 64 chars.
export const requestId = (req, res, next) => {
  const incoming = req.headers['x-request-id'];
  const id =
    typeof incoming === 'string' && incoming.trim() ? incoming.trim().slice(0, 64) : crypto.randomUUID();
  req.requestId = id;
  res.locals.requestId = id;
  res.setHeader('x-request-id', id);
  next();
};
