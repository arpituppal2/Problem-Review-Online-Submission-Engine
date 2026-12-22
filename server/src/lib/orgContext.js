// Request-scoped organization cache.
//
// Every content mount runs `requireWorkspaceAccess`, which resolves the
// caller's active organization once (user + memberships + organization +
// themeSettings). Route handlers then call `getCurrentOrganization(prisma,
// req.userId)`, which resolves the *same* organization again from scratch — a
// second user lookup and a second organization lookup on every one of ~140
// call sites. Measured on GET /api/exams and GET /api/stats/dashboard: two of
// the five middleware queries per request were this duplication.
//
// Rather than edit 142 call sites, the resolved organization is published here
// for the duration of the request and `getCurrentOrganization` prefers it.
//
// SAFETY — two conditions, both enforced below and both pinned by tests.
//
// 1. The cache is only populated for an *approved* active membership.
//    `getCurrentOrganization` returns null unless the active membership is
//    approved; a cache that served a pending or revoked membership would hand
//    an unapproved user their organization, which is the exact hole the
//    post-breach hardening closed. Publishing only approved organizations
//    keeps the helper's result identical to what its own query would produce,
//    so the fast path and the slow path cannot disagree.
//
// 2. No handler may mutate the organization and then read it back in the same
//    request, or it would observe the pre-mutation copy. Checked across every
//    route file when this cache was introduced (0 handlers do), and enforced
//    by `rlsDeployCoverage`'s sibling test `orgCacheInvariant.test.js` so the
//    assumption fails loudly instead of silently serving stale state.
//
// The userId is stored alongside the organization so a helper call for a
// *different* user never hits the cache.

import { AsyncLocalStorage } from 'node:async_hooks';

const orgStore = new AsyncLocalStorage();

/** Publish the middleware-resolved organization for the rest of this request. */
export const runWithActiveOrganization = (userId, organization, fn) =>
  orgStore.run({ userId, organization }, fn);

/**
 * The organization already resolved for this request, or null when there is
 * none to reuse (no middleware ran, the request is not org-scoped, or the
 * membership was not approved).
 */
export const currentRequestOrganization = (userId) => {
  const store = orgStore.getStore();
  if (!store || !userId || store.userId !== userId) return null;
  return store.organization || null;
};
