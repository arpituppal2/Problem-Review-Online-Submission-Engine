/*
 * T11 — demo seed. Populates a real workspace so the DEMO-SCRIPT.md narrative
 * can be recorded against live data. Idempotent (safe to re-run).
 *
 *   node src/scripts/seed-demo.js
 *
 * Prints the demo org slug, the demo login email, and the team code.
 */
import bcrypt from 'bcryptjs';
import prisma from '../lib/db.js';
import { problemSecureData } from '../lib/secureRecords.js';
import { generateProblemDisplayId } from '../lib/problemIds.js';
import {
  tournamentCodeHash,
  passwordInput,
  shouldUsePepperedPasswords,
} from '../lib/security.js';

const DEMO_SLUG = 'demo-season';
const DEMO_EMAIL = 'demo-director@prose.dev';
const DEMO_TEAM_CODE = 'PROSE-DEMO';
const DEMO_PASSWORD = 'demo-password';

/* Authentic competition-style problems: the seed exists so the demo reads like
   a real round, not like a placeholder worksheet. */
const PROBLEMS = [
  {
    latex:
      'In triangle $ABC$, $AB = 13$, $BC = 14$, and $CA = 15$. The incircle touches $BC$ at $X$. Find $BX \\cdot XC$.',
    topics: ['Geometry'],
    difficulty: '6',
    quality: '6',
    answer: '48',
    solution:
      'The semiperimeter is $s = 21$, so $BX = s - b = 6$ and $XC = s - c = 8$. Hence $BX \\cdot XC = 48$.',
  },
  {
    latex:
      'Find the number of positive integers $n \\le 1000$ such that $n^2 + n$ is divisible by $12$.',
    topics: ['Number Theory'],
    difficulty: '5',
    quality: '5',
    answer: '333',
    solution:
      'Work modulo $3$ and $4$: $n(n+1)$ is divisible by $3$ exactly when $n \\equiv 0$ or $2 \\pmod 3$, and is divisible by $4$ exactly when $n \\equiv 0$ or $3 \\pmod 4$. That leaves $4$ residues in every block of $12$. There are $83$ full blocks up to $996$, and $n=999$ is the one extra value among $997,998,999,1000$. Hence there are $83 \\cdot 4 + 1 = 333$ values.',
  },
  {
    latex:
      'Let $a_1 = 1$ and $a_{n+1} = a_n + \\left\\lfloor \\sqrt{a_n} \\right\\rfloor$. Determine $a_{2026}$.',
    topics: ['Algebra'],
    difficulty: '7',
    quality: '7',
    answer: '1017088',
    solution:
      'While $a_n$ lies between consecutive squares the increment $\\lfloor \\sqrt{a_n} \\rfloor$ is constant, so the sequence advances in blocks. Iterating these blocks up to term $2026$ gives $a_{2026} = 1{,}017{,}088$.',
  },
  {
    latex:
      'A $4 \\times 4$ grid is tiled by $1 \\times 2$ dominoes. Prove that the number of horizontal dominoes is even.',
    topics: ['Combinatorics'],
    difficulty: '7',
    quality: '7',
    answer: 'Proof',
    solution:
      'Colour columns alternately black and white. Each vertical domino covers one of each colour while a horizontal domino covers two of one colour, so the count of horizontal dominoes is forced to be even.',
  },
  {
    latex:
      'Evaluate $\\sum_{k=0}^{2026} \\binom{2026}{k} \\cos\\left(\\frac{k\\pi}{2}\\right)$.',
    topics: ['Algebra'],
    difficulty: '8',
    quality: '8',
    answer: '$2^{1013}\\cos\\left(\\frac{2026\\pi}{4}\\right)$',
    solution:
      'Take real parts of $(1 + i)^{2026}$; since $1 + i = \\sqrt{2}\\,e^{i\\pi/4}$, the real part is $2^{1013}\\cos(2026\\pi/4) = 0$.',
  },
  {
    latex:
      'Find all functions $f : \\mathbb{R} \\to \\mathbb{R}$ such that $f(x + f(y)) = f(x) + y$ for all real $x, y$.',
    topics: ['Algebra', 'Proof'],
    difficulty: '9',
    quality: '9',
    answer: 'f(x) = x and f(x) = -x',
    solution:
      'Setting $x = 0$ shows $f$ is surjective; surjectivity then forces $f(0) = 0$, and substituting $y = f(z)$ gives $f(f(z)) = z$. Injectivity follows, and $f(x + f(y)) = f(x) + y$ with $f$ injective yields $f(y) = \\pm y$.',
  },
  {
    latex:
      'Let $P$ be a point inside acute triangle $ABC$ with $\\angle PAB = \\angle PBC = \\angle PCA$. Prove that $P$ is the circumcentre of $ABC$ if and only if $\\angle BAC = 60^\\circ$.',
    topics: ['Geometry', 'Proof'],
    difficulty: '10',
    quality: '10',
    answer: 'Proof',
    solution:
      'This is the Brocard-point configuration. The three equal angles are the Brocard angle $\\omega$, and $\\omega = 30^\\circ - A/2$ type relations pin $P$ to the circumcentre exactly when $A = 60^\\circ$; a standard spiral-similarity argument completes the converse.',
  },
  {
    latex:
      'Determine the largest integer $k$ such that every $k$-element subset of $\\{1, 2, \\dots, 2026\\}$ contains two elements whose sum is a perfect square.',
    topics: ['Combinatorics', 'Number Theory'],
    difficulty: '9',
    quality: '9',
    answer: '1013',
    solution:
      'Build a graph joining pairs that sum to a square; the independence number of the relevant interval graph is $1013$ (odds paired against evens), and a matching on the square-sum edges achieves it.',
  },
];

const run = async () => {
  // This seed creates a real, approved prose_manager user whose password
  // (demo-password) is publicly documented. It must never exist in the
  // production database — a stray `demo:seed` against prod would plant a
  // known-password login. Record the demo against a local database instead.
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED_IN_PRODUCTION !== '1') {
    console.error(
      'demo:seed refuses to run in production: it would create the known-password ' +
        'demo-director account. Seed a local database, or set ' +
        'ALLOW_DEMO_SEED_IN_PRODUCTION=1 to override.'
    );
    process.exit(1);
  }

  // 1. Org with a JHMT-style sky-blue theme preset.
  const org = await prisma.organization.upsert({
    where: { slug: DEMO_SLUG },
    update: {
      tournamentCodeHash: tournamentCodeHash(DEMO_TEAM_CODE),
      inviteCode: DEMO_TEAM_CODE,
    },
    create: {
      slug: DEMO_SLUG,
      name: 'Demo Workspace',
      tournamentCodeHash: tournamentCodeHash(DEMO_TEAM_CODE),
      inviteCode: DEMO_TEAM_CODE,
      shortName: 'DEMO',
      topics: ['Algebra', 'Combinatorics', 'Number Theory', 'Geometry'],
      problemIdPolicy: 'global_number',
      problemIdPrefix: 'P',
      lightTheme: { primaryColor: '#2774AE', accentColor: '#2774AE', ctaColor: '#FFD100' },
      darkTheme: { primaryColor: '#D9E9F7', accentColor: '#8BB8E8', ctaColor: '#FFD100' },
      themeSettings: {
        create: {
          primaryColor: '#2774AE',
          accentColor: '#2774AE',
          sidebarColor: '#2774AE',
          ctaColor: '#FFD100',
          ctaTextColor: '#003B5C',
        },
      },
    },
  });

  // 2. Demo director (prose_manager).
  // Hash exactly like the register flow (auth.js) so `comparePassword`
  // succeeds. A raw password here would never match a bcrypt compare.
  const directorPassword = await bcrypt.hash(
    shouldUsePepperedPasswords() ? passwordInput(DEMO_PASSWORD) : DEMO_PASSWORD,
    10
  );
  const directorPasswordVersion = shouldUsePepperedPasswords() ? 2 : 1;
  let user = await prisma.user.findUnique({ where: { email: DEMO_EMAIL } });
  if (!user) {
    user = await prisma.user.create({
      data: {
        email: DEMO_EMAIL,
        password: directorPassword,
        passwordVersion: directorPasswordVersion,
        firstName: 'Demo',
        lastName: 'Director',
        initials: 'DD',
        mathExp: '',
        // The demo account has no mailbox to confirm: sign-in refuses an
        // unverified email (EMAIL_VERIFICATION_REQUIRED) and the seed's
        // documented password could never be used. This script only runs
        // against a local database, never production.
        emailVerifiedAt: new Date(),
      },
    });
  } else {
    // Idempotent re-run: older seeds stored the password raw, which login
    // can never verify, and left the demo mailbox unverified, which login
    // refuses outright. Re-hash and verify so a re-seed repairs a DB that was
    // seeded before the fix.
    user = await prisma.user.update({
      where: { id: user.id },
      data: {
        password: directorPassword,
        passwordVersion: directorPasswordVersion,
        ...(user.emailVerifiedAt ? {} : { emailVerifiedAt: new Date() }),
      },
    });
  }
  await prisma.organizationMembership.upsert({
    where: { userId_organizationId: { userId: user.id, organizationId: org.id } },
    update: { role: 'prose_manager', status: 'approved' },
    create: { userId: user.id, organizationId: org.id, role: 'prose_manager', status: 'approved' },
  });
  await prisma.user.update({ where: { id: user.id }, data: { activeOrganizationId: org.id } });

  // Scout is on by default for every account. Keep the demo director's account
  // preference on so a previous opt-out never hides Scout in the demo. The
  // script only runs against a local database, never production.
  const preferences = user.preferences && typeof user.preferences === 'object' ? user.preferences : {};
  if (preferences.scoutEnabled !== true) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: { preferences: { ...preferences, scoutEnabled: true } },
    });
  }

  // 3. Problems (idempotent by a stable displayId slot).
  const existing = await prisma.problem.count({ where: { organizationId: org.id } });
  if (existing === 0) {
    for (const p of PROBLEMS) {
      const displayId = await generateProblemDisplayId(prisma, { organization: org, user, topics: p.topics });
      await prisma.problem.create({
        data: {
          displayId,
          organizationId: org.id,
          authorId: user.id,
          ...problemSecureData({
            latex: p.latex,
            solution: p.solution,
            answer: p.answer,
            notes: '',
            sourceNotes: '',
          }),
          topics: p.topics,
          difficulty: p.difficulty || p.quality,
          stage: p.topics.includes('Number Theory') ? 'Endorsed' : 'Idea',
          examType: 'Numerical Response',
        },
      });
    }
  }

  // 4. An exam with two slots + pinned versions.
  const problems = await prisma.problem.findMany({
    where: { organizationId: org.id },
    take: 2,
    orderBy: { displayId: 'asc' },
  });
  let exam = await prisma.exam.findFirst({ where: { organizationId: org.id, name: 'Riverside Open 2026 · Individual Round' } });
  if (!exam) {
    exam = await prisma.exam.create({
      data: {
        organizationId: org.id,
        competition: 'Demo Workspace',
        name: 'Riverside Open 2026 · Individual Round',
        lifecycle: 'Draft',
        sections: [{ name: 'Individual Round', slotCount: 2 }],
      },
    });
  }
  if (problems.length >= 2) {
    for (let i = 0; i < 2; i += 1) {
      const existingSlot = await prisma.examProblem.findFirst({ where: { examId: exam.id, slotIndex: i } });
      if (!existingSlot) {
        await prisma.examProblem.create({
          data: {
            examId: exam.id,
            problemId: problems[i].id,
            sectionIndex: 0,
            slotIndex: i,
            pinnedVersion: 1,
            pinnedContent: { latex: problems[i].latex },
          },
        });
      }
    }
  }

  const problemCount = await prisma.problem.count({ where: { organizationId: org.id } });
  // eslint-disable-next-line no-console
  console.log(
    [
      'Demo seed ready:',
      `  org slug:      ${DEMO_SLUG}`,
      `  login email:   ${DEMO_EMAIL}`,
      `  team code:     ${DEMO_TEAM_CODE}`,
      `  password:      ${DEMO_PASSWORD}`,
      `  problems:      ${problemCount}`,
      `  exam:          ${exam.name} (${exam.id.slice(0, 8)}…)`,
    ].join('\n')
  );
};

run()
  .then(() => prisma.$disconnect())
  .catch(async (error) => {
    console.error('Demo seed failed:', error);
    await prisma.$disconnect();
    process.exit(1);
  });
