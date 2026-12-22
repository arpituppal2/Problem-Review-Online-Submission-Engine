import prisma from './db.js';

/**
 * Scout background work is a separate opt-in setting. Interactive Scout stays
 * on by default for every member; unattended cleanup jobs only run when the
 * workspace setting allows them and recheck it before each run.
 */
export const SCOUT_QUEUED_WORK_DISABLED = 'scout_queued_work_disabled';

export const scoutQueuedWorkAllowed = (source) => {
  const settings = source?.settings || source || {};
  return settings.scoutQueuedWorkEnabled === true;
};

export const isScoutQueuedWorkAllowed = async (organizationId, db = prisma) => {
  if (!organizationId) return false;
  const organization = await db.organization.findUnique({
    where: { id: organizationId },
    select: { settings: true },
  });
  return scoutQueuedWorkAllowed(organization);
};

/**
 * A pause is a kill switch, not only a future-enqueue check. Mark queued
 * Scout cleanup rows done with an explicit cancellation result so a worker
 * cannot pick them up after the owner flips the switch.
 */
export const cancelQueuedScoutJobs = async (organizationId, db = prisma) => {
  if (!organizationId) return 0;
  const result = await db.job.updateMany({
    where: {
      kind: 'scout-cleanup',
      status: 'queued',
      payload: { path: ['organizationId'], equals: organizationId },
    },
    data: {
      status: 'done',
      result: { cancelled: SCOUT_QUEUED_WORK_DISABLED, organizationId },
      lockedAt: null,
      lockedBy: null,
      error: null,
    },
  });
  return result?.count || 0;
};
