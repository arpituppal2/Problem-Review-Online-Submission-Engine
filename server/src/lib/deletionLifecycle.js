export const DELETION_STATUS = {
  ACTIVE: 'active',
  REQUESTED: 'delete_requested',
  PENDING: 'pending_deletion',
  ARCHIVED: 'archived',
};

export const EXPIRED_TEAM_CODE_MESSAGE = 'This team code is expired. Write to support for more information.';

export const deletionWindowExpired = (organization, now = new Date()) =>
  Boolean(
    organization?.deletionStatus === DELETION_STATUS.PENDING &&
    organization.deletionReversibleUntil &&
    new Date(organization.deletionReversibleUntil).getTime() <= now.getTime()
  );

export const archiveExpiredDeletion = async (prisma, organization, include = null) => {
  if (!deletionWindowExpired(organization)) return organization;
  const query = {
    where: { id: organization.id },
    data: { deletionStatus: DELETION_STATUS.ARCHIVED },
  };
  if (include) query.include = include;
  return prisma.organization.update(query);
};
