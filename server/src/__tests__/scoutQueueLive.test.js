// Live-DB Scout queue proof. The unit suites use a fake Prisma client; this
// exercises the real Job and ScoutConversation rows: enqueue -> dedupe ->
// handler deletes only expired turns -> pause cancels queued work and the
// worker refuses to run a job after either owner switch is turned off.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.PROSE_FIELD_ENCRYPTION_KEY = process.env.PROSE_FIELD_ENCRYPTION_KEY || 'test-encryption-key';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-scout-queue';

const url = process.env.DATABASE_URL || process.env.DIRECT_URL;
const hasDb = async () => {
  if (!url) return false;
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 2000 });
  try {
    await pool.query('select 1');
    await pool.end();
    return true;
  } catch {
    await pool.end().catch(() => {});
    return false;
  }
};

const dbReady = await hasDb();
const describeDb = dbReady ? describe : describe.skip;

describeDb('Scout cleanup queue vs live DB', () => {
  let prisma;
  let org;
  let user;
  let recentUser;
  let oldConversation;
  let recentConversation;
  let firstJob;
  let cancelledJob;
  let skippedJob;

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const stamp = Date.now();
    org = await prisma.organization.create({
      data: {
        slug: `scout-queue-live-${stamp}`,
        name: 'Scout Queue Live',
        shortName: 'SQL',
        settings: { scoutEnabled: true, scoutQueuedWorkEnabled: true },
        updatedAt: new Date(),
      },
    });
    user = await prisma.user.create({
      data: {
        email: `scout-queue-${stamp}@test.dev`,
        emailVerifiedAt: new Date(),
        password: 'x',
        firstName: 'Live',
        lastName: 'Scout',
        initials: 'LS',
        mathExp: '',
        activeOrganizationId: org.id,
        updatedAt: new Date(),
      },
    });
    recentUser = await prisma.user.create({
      data: {
        email: `scout-queue-recent-${stamp}@test.dev`,
        emailVerifiedAt: new Date(),
        password: 'x',
        firstName: 'Recent',
        lastName: 'Scout',
        initials: 'RS',
        mathExp: '',
        activeOrganizationId: org.id,
        updatedAt: new Date(),
      },
    });
    oldConversation = await prisma.scoutConversation.create({
      data: {
        userId: user.id,
        organizationId: org.id,
        messages: [{ role: 'user', content: 'expired turn' }],
        updatedAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000),
      },
    });
    recentConversation = await prisma.scoutConversation.create({
      data: {
        userId: recentUser.id,
        organizationId: org.id,
        messages: [{ role: 'user', content: 'recent turn' }],
        updatedAt: new Date(),
      },
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    if (org?.id) {
      await prisma.scoutConversation.deleteMany({ where: { organizationId: org.id } });
      await prisma.job.deleteMany({
        where: { id: { in: [firstJob?.id, cancelledJob?.id, skippedJob?.id].filter(Boolean) } },
      });
    }
    const userIds = [user?.id, recentUser?.id].filter(Boolean);
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    if (org?.id) await prisma.organization.deleteMany({ where: { id: org.id } });
    await prisma.$disconnect();
  });

  it('enqueues one cleanup, suppresses duplicates, and deletes only expired turns', async () => {
    const { enqueueScoutCleanup, processJob } = await import('../lib/jobs.js');

    const first = await enqueueScoutCleanup(org.id, { db: prisma });
    expect(first).toMatchObject({ enqueued: true });
    firstJob = await prisma.job.findUnique({ where: { id: first.jobId } });
    expect(firstJob).toMatchObject({
      kind: 'scout-cleanup',
      status: 'queued',
      payload: { organizationId: org.id },
    });

    await expect(enqueueScoutCleanup(org.id, { db: prisma })).resolves.toMatchObject({
      enqueued: false,
      reason: 'already_queued',
      jobId: first.jobId,
    });
    expect(await prisma.job.count({ where: { id: first.jobId } })).toBe(1);

    const result = await processJob({
      kind: 'scout-cleanup',
      payload: { organizationId: org.id },
    });
    expect(result.deleted).toBe(1);
    expect(await prisma.scoutConversation.findUnique({ where: { id: oldConversation.id } })).toBeNull();
    expect(await prisma.scoutConversation.findUnique({ where: { id: recentConversation.id } })).not.toBeNull();
  }, 30000);

  it('cancels queued work on pause and refuses to execute it afterward', async () => {
    const { cancelQueuedScoutJobs } = await import('../lib/scoutQueuedWork.js');
    const { enqueueScoutCleanup, processJob } = await import('../lib/jobs.js');

    await prisma.organization.update({
      where: { id: org.id },
      data: { settings: { scoutEnabled: true, scoutQueuedWorkEnabled: false } },
    });
    await expect(enqueueScoutCleanup(org.id, { db: prisma })).resolves.toMatchObject({
      enqueued: false,
      reason: 'scout_queued_work_disabled',
    });

    cancelledJob = await prisma.job.create({
      data: {
        kind: 'scout-cleanup',
        payload: { organizationId: org.id },
        status: 'queued',
        runAt: new Date(),
        attempts: 0,
      },
    });
    // The first test's producer row is still queued, so the pause must cancel
    // both it and the row created here.
    expect(await cancelQueuedScoutJobs(org.id, prisma)).toBe(2);
    expect(await prisma.job.findUnique({ where: { id: firstJob.id } })).toMatchObject({
      status: 'done',
    });
    cancelledJob = await prisma.job.findUnique({ where: { id: cancelledJob.id } });
    expect(cancelledJob.status).toBe('done');
    expect(cancelledJob.result).toMatchObject({
      cancelled: 'scout_queued_work_disabled',
      organizationId: org.id,
    });

    skippedJob = await prisma.job.create({
      data: {
        kind: 'scout-cleanup',
        payload: { organizationId: org.id },
        status: 'queued',
        runAt: new Date(),
        attempts: 0,
      },
    });
    await expect(
      processJob({ kind: 'scout-cleanup', payload: { organizationId: org.id } })
    ).resolves.toMatchObject({
      skipped: 'scout_queued_work_disabled',
      organizationId: org.id,
    });
    const untouched = await prisma.scoutConversation.findUnique({
      where: { id: recentConversation.id },
    });
    expect(untouched).not.toBeNull();
  }, 30000);
});
