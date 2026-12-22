import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.env.BASE || 'http://127.0.0.1:5173';
if (!['127.0.0.1', 'localhost'].includes(new URL(base).hostname)) {
  throw new Error('This isolated regression must run against a loopback frontend.');
}
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  let maintenance = true;
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // No external APIs/accounts are used. Model the HTTP outcomes that formerly
  // unlocked the client; server authorization is independently route-tested.
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === new URL(base).origin && !url.pathname.startsWith('/api')) return route.continue();
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
    const cors = { 'access-control-allow-origin': base, 'access-control-allow-credentials': 'true',
      'access-control-allow-headers': 'authorization,content-type' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const body = url.pathname.endsWith('/public/maintenance') ? maintenance : {};
    return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
  });
  maintenance = { maintenance: true };
  await page.goto(base);
  await page.getByRole('heading', { name: 'P.R.O.S.E. is under maintenance' }).waitFor();
  const call = async (path) => page.evaluate(async (path) => {
    const { default: api } = await import('/src/utils/api.js');
    await api.get(path);
    return window.__proseMaintenance;
  }, path);
  assert.equal(await call('/auth/me'), true, 'Exempt profile success unlocked maintenance');
  assert.equal(await call('/auth/login'), true, 'Exempt auth success unlocked maintenance');
  maintenance = {};
  assert.equal(await call('/public/maintenance'), true, 'Malformed status unlocked maintenance');
  await page.waitForTimeout(5500); // Exercise the component's poll, not only the interceptor.
  assert.equal(await page.getByRole('heading', { name: 'P.R.O.S.E. is under maintenance' }).count(), 1);
  maintenance = { maintenance: false };
  assert.equal(await call('/public/maintenance'), false);
  await page.getByRole('heading', { name: 'P.R.O.S.E. is under maintenance' }).waitFor({ state: 'hidden' });
  await page.goto(`${base}/login`);
  await page.getByRole('heading', { name: 'Sign in to P.R.O.S.E' }).waitFor();
  assert.deepEqual(errors, [], 'Client runtime exceptions');
  console.log('PASS: maintenance stays locked on exempt successes/malformed polling, explicit false unlocks, login renders, no runtime exceptions.');
} finally {
  await browser.close();
}
