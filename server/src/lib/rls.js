// RLS context — the piece that makes row-level security actually enforce for
// the Prisma/Express app instead of being a well-tested-but-bypassed safety
// net.
//
// How it works:
//   * The app's RLS policies resolve the caller through `auth.uid()`, which on
//     Supabase reads the `request.jwt.claim.sub` GUC. That maps to the app
//     user's `supabaseUserId`.
//   * `withRlsContext` opens one transaction on the least-privilege
//     `rlsClient` (app_user role — no BYPASSRLS), sets
//     `request.jwt.claim.sub` transaction-locally, and runs the rest of the
//     request inside it. Every Prisma query that goes through the db proxy
//     (db.js) rides that transaction and is therefore filtered by the
//     policies.
//   * Unauthenticated flows (login, register, live join, password reset) and
//     owner-mode are NOT scoped to a single user and therefore keep the
//     privileged base client, where route-level organizationId checks remain
//     the defense — exactly as before this change.
//
// If `supabaseUserId` is null (unauthenticated, owner-mode, dev/test with the
// legacy app JWT), or `rlsClient` is unset (RLS_DATABASE_URL not configured),
// the callback runs against the base client unchanged.
import prisma, { rlsClient } from './db.js';
import { rlsStore } from './rlsStore.js';

/**
 * Run `fn` under the RLS identity of `supabaseUserId`.
 *
 * `client` defaults to `rlsClient` (the least-privilege app_user connection).
 * Tests may pass a dedicated client explicitly. Returns fn's result; rethrows
 * on error. Degrades to `fn(prisma)` when there is no caller identity or no
 * RLS client.
 *
 * The transaction spans the whole request (see runRequestInRlsContext), so
 * the timeout must cover slow requests, not just single queries. Prisma's
 * 5s default killed ordinary admin saves with "Transaction already closed"
 * surfaced raw in the UI — hence an explicit, env-tunable budget. Scout
 * turns run the reasoning model inside this transaction, and a slow model
 * turn can take minutes; a short budget closed the transaction before the
 * reply was saved, leaving an empty chat in history. Keep the default above
 * the longest expected model turn and let deployments tune it with the env.
 */
const DEFAULT_RLS_TX_TIMEOUT_MS = 10 * 60_000;
const configuredRlsTimeout = Number(process.env.RLS_TX_TIMEOUT_MS);
const RLS_TX_TIMEOUT_MS = Number.isFinite(configuredRlsTimeout) && configuredRlsTimeout > 0
  ? configuredRlsTimeout
  : DEFAULT_RLS_TX_TIMEOUT_MS;
export const withRlsContext = async (supabaseUserId, fn, client = rlsClient) => {
  if (!supabaseUserId || !client) return fn(prisma);
  return client.$transaction(
    async (tx) => {
      await tx.$executeRaw`select set_config('request.jwt.claim.sub', ${String(supabaseUserId)}, true)`;
      return rlsStore.run({ db: tx }, () => fn(tx));
    },
    { timeout: RLS_TX_TIMEOUT_MS }
  );
};

/**
 * Wrap the remainder of an Express request in the caller's RLS context.
 *
 * The transaction stays open until the response is finished (or the
 * connection closes), so every DB query the route performs — including in
 * downstream middleware like `requireWorkspaceAccess` — is filtered by the
 * policies. Resolves when the response finishes; rethrows so Express's error
 * handler can still respond if the body of the request throws before headers
 * are sent.
 */
export const runRequestInRlsContext = (supabaseUserId, req, res, next) =>
  withRlsContext(supabaseUserId, () => {
    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        res.removeListener?.('finish', release);
        res.removeListener?.('close', release);
        if (req.releaseRlsContext === release) delete req.releaseRlsContext;
      };
      const release = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };
      // Long-lived responses (SSE streams) can release the tenant transaction
      // once their setup DB work is done instead of holding it open until the
      // socket closes.
      req.releaseRlsContext = release;
      res.once('finish', release);
      res.once('close', release);
      try {
        next();
      } catch (error) {
        cleanup();
        reject(error);
      }
    });
  }).catch((error) => {
    if (!res.headersSent) next(error);
  });
