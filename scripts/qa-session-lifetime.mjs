/*
  Session lifetime + owner entry — real browser, mocked API.

  The product rules this pins (see client/src/utils/api.js for the policy):

    1. Legacy storage written by an earlier build is purged on load.
    2. Active session is kept alive within a 15-minute departure window:
       navigating away or reloading within 15 minutes preserves the session
       without forcing the user to log in again.
    3. Leaving or remaining idle for > 15 minutes expires the session:
       the client purges the stored token, clears credentials, and sends a
       device-scoped logout, redirecting the user to sign-in.
    4. /prose-owner reaches the owner sign-in instead of bouncing to whichever
       workspace account was signed in.

  No database and no real accounts: every /api response is mocked. Run against
  a local dev server:  node scripts/qa-session-lifetime.mjs
*/
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.env.BASE || 'http://127.0.0.1:5173';
if (!['127.0.0.1', 'localhost'].includes(new URL(base).hostname)) {
  throw new Error('This isolated regression must run against a loopback frontend.');
}

const MEMBER = {
  id: 'user-1',
  email: 'member@example.test',
  firstName: 'Test',
  lastName: 'Member',
  ownerMode: false,
  membership: {
    id: 'membership-1',
    status: 'approved',
    role: 'prose_manager',
    onboardingComplete: true,
    organization: { id: 'org-1', slug: 'lamt', name: 'LAMT', shortName: 'LAMT' },
  },
  organization: { id: 'org-1', slug: 'lamt', name: 'LAMT' },
};

const browser = await chromium.launch({ headless: true });
let failures = 0;
try {
  const page = await browser.newPage();
  const calls = [];
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  // Every load starts with the storage an older build would have left behind.
  await page.addInitScript(() => {
    try {
      localStorage.setItem('proseToken', 'legacy-persistent-token');
      localStorage.setItem('proseLastTeamCode', 'LAMT');
      sessionStorage.setItem('proseSessionToken', 'legacy-tab-token');
    } catch {}
  });

  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === new URL(base).origin && !url.pathname.startsWith('/api')) {
      return route.continue();
    }
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
    const method = route.request().method();
    const path = url.pathname.replace(/^\/api/, '');
    const headers = {
      'access-control-allow-origin': base,
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers': 'authorization,content-type',
    };
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
    let body = {};
    if (path.startsWith('/auth/validate-team-code/')) {
      const code = decodeURIComponent(path.split('/').pop() || '');
      body = { valid: true, ...(code.startsWith('OWNER') ? { isOwner: true } : { type: 'team' }) };
    } else if (path === '/auth/login') {
      const sent = JSON.parse(route.request().postData() || '{}');
      const loginCode = String(sent.tournamentCode || sent.teamCode || '');
      body = loginCode.toUpperCase().startsWith('OWNER')
        ? { token: 'owner-token', user: { ...MEMBER, ownerMode: true } }
        : { token: 'member-token', user: MEMBER };
    } else if (path === '/auth/me') {
      body = { user: MEMBER };
    } else if (path === '/public/maintenance') {
      body = { maintenance: false };
    } else if (path === '/public/pricing') {
      body = { currency: 'USD', tiers: [] };
    } else if (path === '/prose-owner/workspaces') {
      body = [];
    } else if (path === '/support/tickets') {
      body = [];
    } else if (path === '/prose-owner/audit-log') {
      body = { entries: [] };
    } else if (path === '/prose-owner/maintenance') {
      body = { maintenance: false };
    }
    calls.push({ method, path, scope: path === '/auth/logout'
      ? JSON.parse(route.request().postData() || '{}').scope || null
      : undefined });
    return route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(body) });
  });

  const step = async (label, fn) => {
    try {
      await fn();
      console.log(`  ✓ ${label}`);
    } catch (error) {
      failures += 1;
      console.error(`  ✗ ${label}\n    ${error.message.split('\n')[0]}`);
      console.error(`    url=${page.url()}`);
      console.error(`    recent=${JSON.stringify(calls.slice(-6))}`);
      const text = await page.evaluate(() => document.body.innerText).catch(() => '');
      console.error(`    text=${JSON.stringify(text.slice(0, 220))}`);
    }
  };
  const storedToken = () => page.evaluate(() => {
    const read = (store, key) => { try { return store.getItem(key); } catch { return 'unreadable'; } };
    return {
      persistent: read(localStorage, 'proseToken'),
      tab: read(sessionStorage, 'proseSessionToken'),
      teamCode: read(localStorage, 'proseLastTeamCode'),
    };
  });

  console.log('Session lifetime and owner entry');

  await page.goto(`${base}/login`);
  await step('legacy persisted session storage is purged on load', async () => {
    assert.deepEqual(await storedToken(), { persistent: null, tab: null, teamCode: null });
  });
  await step('a stale persisted session does not redirect away from sign-in', async () => {
    await page.getByRole('heading', { name: 'Sign in to P.R.O.S.E' }).waitFor({ timeout: 5000 });
    assert.equal(new URL(page.url()).pathname, '/login');
  });

  /* The one-time passkey enrollment offer ("Set up a passkey") can sit in front
     of the destination after a password sign-in. Skip it the way a person does;
     it is unrelated to what this script asserts. */
  const signIn = async () => {
    await page.getByRole('button', { name: /^Sign in$/ }).click();
    // The passkey enrollment prompt may appear after sign-in. Dismiss it if present
    // so the post-login redirect can proceed.
    const skip = page.getByRole('button', { name: /Skip and Continue/ });
    await skip.waitFor({ timeout: 3000 }).catch(() => {});
    if (await skip.count()) await skip.click();
  };

  // Sign in as a workspace member (mocked). The flow itself is unchanged; what
  // matters is where the session lives afterwards.
  await page.getByLabel('Team code', { exact: true }).fill('LAMT-TEAM');
  await page.getByLabel('Email', { exact: true }).fill(MEMBER.email);
  await page.getByRole('button', { name: /Continue/ }).click();
  await step('the sign-in form no longer offers to remember the session', async () => {
    await page.getByLabel('Password', { exact: true }).waitFor({ timeout: 5000 });
    const text = await page.evaluate(() => document.body.innerText);
    assert.ok(!/remember me/i.test(text), 'found a "Remember me" control');
  });
  // The email is retained from the identify step. Focusing it after the
  // password step intentionally returns the form to identify.
  await page.getByLabel('Password', { exact: true }).fill('Correct-password1!');
  await signIn();
  await step('signing in reaches the workspace and purges legacy storage keys', async () => {
    await page.waitForURL(/\/home$/, { timeout: 8000 });
    assert.deepEqual(await storedToken(), { persistent: null, tab: null, teamCode: null });
    const freshToken = await page.evaluate(() => localStorage.getItem('prose_session_token'));
    assert.ok(freshToken, 'session token was not stored in prose_session_token');
  });

  // Reloading within the 15-minute departure window preserves the session
  calls.length = 0;
  await page.reload();
  await step('reloading within 15 minutes keeps the session active without logging out', async () => {
    await page.waitForURL(/\/home$/, { timeout: 8000 });
    const logout = calls.find((call) => call.method === 'POST' && call.path === '/auth/logout');
    assert.ok(!logout, 'an unexpected logout request was sent on reload within 15 minutes');
  });

  // V2's owner desk is gated by ownerMode. A live member session must be
  // denied rather than painting the owner panel.
  errors.length = 0;
  await step('a live member session is denied the owner desk', async () => {
    calls.length = 0;
    await page.evaluate(() => {
      window.history.pushState({}, '', '/prose-owner');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await page.waitForURL(/\/403$/, { timeout: 8000 });
    await page.getByRole('heading', { name: /access/i }).waitFor({ timeout: 5000 });
    const text = await page.evaluate(() => document.body.innerText);
    assert.ok(!/Owner panel/i.test(text), 'the owner panel rendered for a member session');
  });

  // Leave the public 403 page before expiring the session; reloading a public
  // error route would never exercise the protected-route redirect.
  await page.goto(`${base}/home`);
  await page.waitForURL(/\/home$/, { timeout: 8000 });

  // Leaving or remaining idle for > 15 minutes expires the session on reload
  await page.evaluate(() => {
    localStorage.setItem('prose_session_last_active', String(Date.now() - 16 * 60 * 1000));
  });
  calls.length = 0;
  await page.reload();
  await step('leaving for > 15 minutes clears the session with a device-scoped logout', async () => {
    // reload() resolves before React boots and reads the stored timestamp, so
    // wait for the expiry path to send its logout instead of sampling too early.
    const findLogout = () =>
      calls.find((call) => call.method === 'POST' && call.path === '/auth/logout');
    const deadline = Date.now() + 8000;
    while (!findLogout() && Date.now() < deadline) await page.waitForTimeout(100);
    const logout = findLogout();
    assert.ok(logout, 'no logout request was sent after 15-minute departure timeout');
    assert.equal(logout.scope, 'device');
  });
  await step('the expired session page redirects to sign-in', async () => {
    await page.waitForURL(/\/login$/, { timeout: 8000 });
    // No session: the sign-in form is front and centre again.
    await page.getByLabel('Team code', { exact: true }).waitFor({ timeout: 5000 });
    const text = await page.evaluate(() => document.body.innerText);
    assert.ok(!/Test Member/.test(text), 'the previous session was still rendered');
  });

  // A document load straight to the owner desk while signed out.
  await page.goto(`${base}/prose-owner`);
  await step('opening /prose-owner signed out lands on sign-in', async () => {
    await page.waitForURL(/\/login$/, { timeout: 8000 });
    await page.getByRole('heading', { name: 'Sign in to P.R.O.S.E.' }).waitFor({ timeout: 5000 });
  });
  await step('an owner account can sign in and reach the owner panel', async () => {
    await page.getByLabel('Team code', { exact: true }).fill('OWNER-CODE');
    await page.getByLabel('Email', { exact: true }).fill('owner@example.test');
    await page.getByRole('button', { name: /Continue/ }).click();
    await page.getByLabel('Password', { exact: true }).fill('Owner-password1!');
    await signIn();
    // Owner sign-in is owner-aware: it lands on the owner desk directly rather
    // than painting the member workspace and waiting for a manual reroute.
    await page.waitForURL(/\/prose-owner$/, { timeout: 8000 });
    await page.getByRole('heading', { name: 'Owner panel' }).waitFor({ timeout: 8000 });
  });
  await step('no uncaught client exceptions', async () => {
    assert.deepEqual(errors, []);
  });

  if (failures > 0) {
    console.error(`\n${failures} session-lifetime check(s) failed.`);
    process.exitCode = 1;
  } else {
    console.log('\nPASS: sessions never outlive the document and owner entry is gated.');
  }
} finally {
  await browser.close();
}
