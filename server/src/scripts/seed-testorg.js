/*
 * TESTORG seed — a throwaway local workspace for exercising the full app
 * (including passkey enrollment) before going to prod. Idempotent
 * (safe to re-run: it upserts the org + user and resets the password).
 *
 *   DATABASE_URL=postgresql://postgres:postgres@localhost:5432/mathplatform \
 *     node src/scripts/seed-testorg.js
 *
 * Prints the org slug, login email, team code, and password.
 *
 * NEVER run against production: it creates a publicly documented
 * known-password login (demo@prose.lamt.net / TESTORG).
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

const TEST_SLUG = 'testorg';
const TEST_EMAIL = 'demo@prose.lamt.net';
const TEST_TEAM_CODE = 'TESTORG';
const TEST_PASSWORD = 'TESTORG';

const PROBLEMS = [
  {
    latex: 'Find the sum of the first 100 positive integers.',
    topics: ['Number Theory'],
    difficulty: '3',
    answer: '5050',
    solution: 'n(n+1)/2 with n = 100.',
  },
  {
    latex: 'Solve for x: 2x + 5 = 17.',
    topics: ['Algebra'],
    difficulty: '2',
    answer: '6',
    solution: 'Subtract 5, then divide by 2.',
  },
  {
    latex: 'How many diagonals does a hexagon have?',
    topics: ['Combinatorics'],
    difficulty: '4',
    answer: '9',
    solution: 'n(n-3)/2 with n = 6.',
  },
];

const run = async () => {
  // Known-password login: local only, same guard shape as seed-demo.
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED_IN_PRODUCTION !== '1') {
    console.error(
      'testorg:seed refuses to run in production: it would create the known-password ' +
        'demo@prose.lamt.net account. Seed a local database, or set ' +
        'ALLOW_DEMO_SEED_IN_PRODUCTION=1 to override.'
    );
    process.exit(1);
  }

  // 1. Org.
  const org = await prisma.organization.upsert({
    where: { slug: TEST_SLUG },
    update: {
      tournamentCodeHash: tournamentCodeHash(TEST_TEAM_CODE),
      inviteCode: TEST_TEAM_CODE,
    },
    create: {
      slug: TEST_SLUG,
      name: 'TESTORG',
      tournamentCodeHash: tournamentCodeHash(TEST_TEAM_CODE),
      inviteCode: TEST_TEAM_CODE,
      shortName: 'TEST',
      topics: ['Algebra', 'Combinatorics', 'Number Theory'],
      problemIdPolicy: 'global_number',
      problemIdPrefix: 'T',
    },
  });

  // 2. Manager login. Hash exactly like the register flow (auth.js) so
  // `comparePassword` succeeds.
  const hashed = await bcrypt.hash(
    shouldUsePepperedPasswords() ? passwordInput(TEST_PASSWORD) : TEST_PASSWORD,
    10
  );
  const passwordVersion = shouldUsePepperedPasswords() ? 2 : 1;
  let user = await prisma.user.findUnique({ where: { email: TEST_EMAIL } });
  if (!user) {
    user = await prisma.user.create({
      data: {
        email: TEST_EMAIL,
        password: hashed,
        passwordVersion,
        firstName: 'Test',
        lastName: 'Org',
        initials: 'TO',
        mathExp: '',
      },
    });
  } else {
    user = await prisma.user.update({
      where: { id: user.id },
      data: { password: hashed, passwordVersion },
    });
  }
  await prisma.organizationMembership.upsert({
    where: { userId_organizationId: { userId: user.id, organizationId: org.id } },
    update: { role: 'prose_manager', status: 'approved' },
    create: { userId: user.id, organizationId: org.id, role: 'prose_manager', status: 'approved' },
  });
  await prisma.user.update({ where: { id: user.id }, data: { activeOrganizationId: org.id } });

  // 3. A few problems so the workspace is usable (idempotent: only when empty).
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
          difficulty: p.difficulty,
          stage: 'Idea',
          examType: 'Numerical Response',
        },
      });
    }
  }
  const problemCount = await prisma.problem.count({ where: { organizationId: org.id } });

  // eslint-disable-next-line no-console
  console.log(
    [
      'TESTORG seed ready:',
      `  org slug:      ${TEST_SLUG}`,
      `  login email:   ${TEST_EMAIL}`,
      `  team code:     ${TEST_TEAM_CODE}`,
      `  password:      ${TEST_PASSWORD}`,
      `  problems:      ${problemCount}`,
    ].join('\n')
  );
};

run()
  .then(() => prisma.$disconnect())
  .catch(async (error) => {
    console.error('TESTORG seed failed:', error);
    await prisma.$disconnect();
    process.exit(1);
  });
