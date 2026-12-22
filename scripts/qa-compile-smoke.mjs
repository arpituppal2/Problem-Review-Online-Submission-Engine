/*
  qa-compile-smoke.mjs — compile a real PDF through the DEPLOYED API.

  The LaTeX path is the most environment-sensitive thing PROSE ships (engine
  binary, privilege drop, cache ownership, DB persistence). Route-level checks
  can only prove the endpoint is mounted; this script proves a document
  actually renders end to end, exactly as the exam builder's "Compile to PDF"
  button does: POST /api/compile (multipart, authenticated) → { url } →
  GET url → PDF bytes.

  Usage:
    BASE=https://prose.lamt.net SMOKE_EMAIL=you@x.com SMOKE_PASSWORD=... \
      node scripts/qa-compile-smoke.mjs

  Machine runs can skip login by minting a JWT and passing SMOKE_TOKEN
  instead of credentials.

  Credentials are never stored: pass them per-run via env. Exit codes:
    0 = compile round-trip verified
    1 = a step failed (message says which)
    2 = configuration missing (no BASE/credentials supplied)
*/

const BASE = (process.env.BASE || 'https://prose.lamt.net').replace(/\/$/, '');
const email = process.env.SMOKE_EMAIL;
const password = process.env.SMOKE_PASSWORD;
const staticToken = process.env.SMOKE_TOKEN;

if (!staticToken && (!email || !password)) {
  console.error(
    'qa-compile-smoke: SMOKE_EMAIL and SMOKE_PASSWORD are required (or ' +
      'SMOKE_TOKEN for machine runs). A real login is the only way to reach ' +
      'the authenticated compile endpoint. Nothing was sent to the server.'
  );
  process.exit(2);
}

const fail = (msg) => {
  console.error(`FAIL ${msg}`);
  process.exit(1);
};

// 1. Log in with real credentials (or accept a pre-minted token).
let token = staticToken;
if (!token) {
  let loginRes;
  try {
    loginRes = await fetch(`${BASE}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
  } catch (err) {
    fail(`cannot reach ${BASE} (${err.cause?.code || err.message})`);
  }
  if (!loginRes.ok) {
    console.error(
      `qa-compile-smoke: login failed (${loginRes.status}). Check the credentials; ` +
        'nothing else was attempted.'
    );
    process.exit(1);
  }
  token = (await loginRes.json()).token;
}
if (!token) fail('no token available');
console.log('PASS  auth ready');

// 2. Compile a minimal, valid document through the deployed engine.
const tex = [
  '\\documentclass{article}',
  '\\begin{document}',
  'PROSE compile smoke test — OK.',
  '\\end{document}',
  '',
].join('\n');

const form = new FormData();
// The route reads req.body.latex (a text field), not a file field.
form.append('latex', tex);

const compileRes = await fetch(`${BASE}/api/compile`, {
  method: 'POST',
  headers: { authorization: `Bearer ${token}` },
  body: form,
}).catch((err) => fail(`cannot reach ${BASE} (${err.cause?.code || err.message})`));
if (!compileRes.ok) {
  const body = await compileRes.text();
  fail(`compile returned ${compileRes.status}: ${body.slice(0, 300)}`);
}
const { url } = await compileRes.json();
if (!url) fail('compile returned no PDF url');
console.log('PASS  compile →', url.replace(/^.*\/api\/pdf\//, '/api/pdf/'));

// 3. Fetch the persisted PDF and verify it is real PDF bytes.
const pdfRes = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
if (!pdfRes.ok) fail(`PDF fetch returned ${pdfRes.status}`);
const type = pdfRes.headers.get('content-type') || '';
if (!type.includes('pdf')) fail(`unexpected content-type: ${type}`);
const bytes = Buffer.from(await pdfRes.arrayBuffer());
if (bytes.subarray(0, 5).toString('ascii') !== '%PDF-') {
  fail('response body is not a PDF (missing %PDF- magic)');
}
console.log(`PASS  pdf fetched (${bytes.byteLength} bytes, ${type})`);

console.log('qa-compile-smoke: compile round-trip verified against', BASE);
