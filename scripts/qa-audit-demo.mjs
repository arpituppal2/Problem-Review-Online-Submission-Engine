/*
  qa-audit-demo.mjs — reviewer-proof the demo.
  Mints a demo session and exercises mutations across every surface, then
  reports:
    1. responses that are not 2xx
    2. mutations the sandbox does not handle (server logs [DEMO-UNHANDLED-MUTATION])
    3. anything answering 500
  SERVER=http://localhost:5000 node scripts/qa-audit-demo.mjs
*/

const SERVER = (process.env.SERVER || 'http://localhost:5000').replace(/\/$/, '');

const results = [];
let unhandled = 0;

const record = (name, ok, detail = '') => {
  results.push({ name, ok });
  if (!ok) unhandled += 1;
  console.log(`${ok ? 'ok  ' : 'HIT '} ${name}${detail ? ` — ${detail}` : ''}`);
};

const session = await fetch(`${SERVER}/api/demo/session`, { method: 'POST' }).then((r) => r.json());
const auth = { authorization: `Bearer ${session.token}`, 'content-type': 'application/json' };

const call = async (method, path, body) => {
  const res = await fetch(`${SERVER}/api/demo/proxy?__demoPath=${encodeURIComponent(path)}`, {
    method,
    headers: auth,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, data };
};

// { name, method, path, body?, expect: [200, 201, ...], goodErrors: [/regex/] }
// A mutation is "handled" when it answers in `expect` or with a deliberate
// demo-mode message matching `goodErrors`. Anything else is a gap.
const MUTATIONS = [
  // Problems / inventory
  { name: 'create problem', method: 'POST', path: '/problems', body: { latex: '\\begin{document}x\\end{document}', answer: '42', quality: '6', examType: 'Numerical Answer', stage: 'Idea' }, expect: [200, 201] },
  { name: 'list problems (read)', method: 'GET', path: '/problems', expect: [200] },
  { name: 'update problem', method: 'PATCH', path: '/problems/demo-problem-1', body: { quality: '7' }, expect: [200], goodErrors: [/not found/i] },

  // Review / feedback — the real client path is POST /feedback (GiveFeedback);
  // the sandbox validates that work is included, as the real app does.
  { name: 'submit feedback', method: 'POST', path: '/feedback', body: { problemId: 'I-0001', feedback: 'Nice problem', work: 'Tried mod 5.', severity: 'minor' }, expect: [200, 201], goodErrors: [/not found|show your work/i] },

  // Views (new surface)
  { name: 'create saved view', method: 'POST', path: '/views', body: { name: 'Audit view', filters: { stage: 'Needs Review' } }, expect: [200, 201] },
  { name: 'list views (read)', method: 'GET', path: '/views', expect: [200] },

  // Inbox (new surface) — real client paths: PATCH /:id/read, POST read-all
  { name: 'list notifications (read)', method: 'GET', path: '/user/notifications', expect: [200] },
  { name: 'mark notification read', method: 'PATCH', path: '/user/notifications/notif-1/read', expect: [200], goodErrors: [/not found/i] },
  { name: 'mark all read', method: 'POST', path: '/user/notifications/read-all', expect: [200] },
  { name: 'dismiss notification', method: 'DELETE', path: '/user/notifications/notif-2', expect: [200], goodErrors: [/not found/i] },

  // Exams
  { name: 'list exams (read)', method: 'GET', path: '/exams', expect: [200] },
  { name: 'create exam', method: 'POST', path: '/exams', body: { name: 'Audit Exam', competition: 'Audit', examTopics: ['Algebra'] }, expect: [200, 201] },

  // Discussions
  { name: 'list boards (read)', method: 'GET', path: '/discussions/boards', expect: [200] },

  // Compile is deliberately absent in the demo; the sandbox must say so.
  { name: 'compile pdf', method: 'POST', path: '/compile', body: { latex: 'x' }, expect: [], goodErrors: [/not part of the public demo/i] },

  // Settings mutations that exist in the real app (PUT is the real client path)
  { name: 'update profile', method: 'PUT', path: '/user/profile', body: { firstName: 'Demo', lastName: 'User', initials: 'DU', mathExp: 'audit' }, expect: [200] },
  { name: 'save theme override', method: 'PATCH', path: '/user/preferences', body: { preferences: { themeOverride: { lightTheme: { primaryColor: '#2774AE' } } } }, expect: [200] },
  { name: 'clear theme override', method: 'PATCH', path: '/user/preferences', body: { preferences: { themeOverride: null } }, expect: [200] },
  { name: 'unhandled mutation stays honest', method: 'PATCH', path: '/definitely/not/handled', body: { x: 1 }, expect: [], goodErrors: [/not part of the public demo/i] },
];

console.log(`demo session minted (user ${session.user?.id || '?'})\n`);

for (const m of MUTATIONS) {
  const res = await call(m.method, m.path, m.body);
  const expected = m.expect?.includes(res.status) ?? false;
  const goodError =
    !expected && m.goodErrors?.some((re) => re.test(JSON.stringify(res.data || {})) || re.test(String(res.data?.error || '')));
  record(m.name, expected || goodError, `HTTP ${res.status} ${JSON.stringify(res.data).slice(0, 90)}`);
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} handled gracefully. ${unhandled} gap(s).`);
process.exit(unhandled === 0 ? 0 : 1);
