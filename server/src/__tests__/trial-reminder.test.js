// H: in-app trial reminders. ensureTrialReminderNotifications emits exactly one
// "trial ends soon" notification per approved member per trial, only inside the
// 7-day warning window, and is idempotent (trialReminderSentAt gate). These pin
// the lazy, no-cron behavior end to end against a real DB.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ensureTrialReminderNotifications, trialBillingSettings } from '../lib/billing.js';

const url = process.env.DATABASE_URL || process.env.DIRECT_URL;
const hasDb = async () => {
  if (!url) return false;
  const { default: pg } = await import('pg');
  const p = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 2000 });
  try {
    await p.query('select 1');
    await p.end();
    return true;
  } catch {
    await p.end().catch(() => {});
    return false;
  }
};

const dbReady = await hasDb();
const describeDb = dbReady ? describe : describe.skip;

describeDb('trial reminder notifications', () => {
  let prisma;
  let org;
  let members;

  const orgWithTrial = (trialEndsAt, extra = {}) => ({
    id: org.id,
    slug: org.slug,
    settings: {
      billing: { ...trialBillingSettings(), trialEndsAt: new Date(trialEndsAt).toISOString(), ...extra },
    },
  });

  beforeAll(async () => {
    ({ default: prisma } = await import('../lib/db.js'));
    const stamp = Date.now();
    org = await prisma.organization.create({
      data: { slug: `trial-${stamp}`, name: 'Trial Test', shortName: 'TT', updatedAt: new Date() },
    });
    members = [];
    for (let i = 0; i < 2; i += 1) {
      const user = await prisma.user.create({
        data: {
          email: `trial-${stamp}-${i}@test.dev`,
          password: 'x',
          firstName: 'Tr',
          lastName: `U${i}`,
          initials: `T${i}`,
          mathExp: '',
          updatedAt: new Date(),
        },
      });
      await prisma.organizationMembership.create({
        data: {
          userId: user.id,
          organizationId: org.id,
          role: 'contributor',
          status: 'approved',
          updatedAt: new Date(),
        },
      });
      members.push(user.id);
    }
  }, 30000);

  afterAll(async () => {
    if (org) {
      await prisma.organizationMembership.deleteMany({ where: { organizationId: org.id } });
      await prisma.organization.delete({ where: { id: org.id } }).catch(() => {});
    }
    await prisma?.$disconnect();
  });

  it('emits one notification per approved member inside the 7-day window', async () => {
    const trial = orgWithTrial(Date.now() + 3 * 24 * 60 * 60 * 1000); // 3 days left
    const count = await ensureTrialReminderNotifications(prisma, trial);
    expect(count).toBe(2);

    const notes = await prisma.notification.findMany({ where: { type: 'trial_ending' } });
    const forThisOrg = notes.filter((n) => members.includes(n.userId));
    expect(forThisOrg.length).toBe(2);
    expect(forThisOrg[0].message).toMatch(/trial ends in 3 days/i);
  });

  it('does not duplicate on repeat reads (idempotent via trialReminderSentAt)', async () => {
    // Real callers re-read the org from the DB each request; the marker the
    // first call wrote must gate the second call.
    const persisted = await prisma.organization.findUnique({
      where: { id: org.id },
      select: { settings: true },
    });
    const second = await ensureTrialReminderNotifications(prisma, {
      id: org.id,
      slug: org.slug,
      settings: persisted?.settings || {},
    });
    expect(second).toBeNull(); // already reminded
    const notes = await prisma.notification.findMany({ where: { type: 'trial_ending' } });
    expect(notes.filter((n) => members.includes(n.userId)).length).toBe(2);
  });

  it('stays silent before the warning window (more than 7 days out)', async () => {
    const trial = orgWithTrial(Date.now() + 20 * 24 * 60 * 60 * 1000);
    const count = await ensureTrialReminderNotifications(prisma, trial);
    expect(count).toBeNull();
  });

  it('does not warn again once a fresh reminder was sent (marker persists)', async () => {
    const trial = orgWithTrial(Date.now() + 5 * 24 * 60 * 60 * 1000, {
      trialReminderSentAt: new Date().toISOString(),
    });
    const count = await ensureTrialReminderNotifications(prisma, trial);
    expect(count).toBeNull();
  });
});
