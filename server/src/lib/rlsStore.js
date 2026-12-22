// Request-scoped store for the RLS transaction client.
//
// Lifted into its own module so both db.js (the proxy) and rls.js (the
// transaction wrapper) can import it without a circular dependency. The store
// is empty outside a request: route handlers then fall back to the base
// PrismaClient (the privileged connection), which is correct for
// unauthenticated, owner-mode, and dev/test paths.
import { AsyncLocalStorage } from 'node:async_hooks';

export const rlsStore = new AsyncLocalStorage();
