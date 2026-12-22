// Owner-controlled workspace access. This lives in Organization.settings so a
// pause or soft ban needs no schema migration and survives deploys. The status
// is enforced at the request boundary by middleware/auth.js; the stored
// message is shown to members on the pending screen.
export const WORKSPACE_ACCESS = Object.freeze({
  ACTIVE: 'active',
  PAUSED: 'paused',
  BANNED: 'banned',
});

export const WORKSPACE_ACCESS_STATUSES = Object.freeze(Object.values(WORKSPACE_ACCESS));

export const isWorkspaceAccessStatus = (value) =>
  WORKSPACE_ACCESS_STATUSES.includes(String(value || '').trim().toLowerCase());

export const defaultWorkspaceAccessMessage = (status) => {
  if (status === WORKSPACE_ACCESS.PAUSED) {
    return 'This workspace is paused by P.R.O.S.E. Contact support to request an unlock.';
  }
  if (status === WORKSPACE_ACCESS.BANNED) {
    return 'This workspace has been restricted by P.R.O.S.E. Contact support to request an unlock.';
  }
  return '';
};

/**
 * Read the member-facing access state. Unknown or missing values are active:
 * a malformed setting must never lock a workspace out.
 */
export const readWorkspaceAccess = (settings = {}) => {
  const raw = settings?.accessControl;
  const status = isWorkspaceAccessStatus(raw?.status)
    ? String(raw.status).trim().toLowerCase()
    : WORKSPACE_ACCESS.ACTIVE;
  if (status === WORKSPACE_ACCESS.ACTIVE) {
    return {
      status: WORKSPACE_ACCESS.ACTIVE,
      message: '',
      reason: '',
      updatedAt: null,
    };
  }
  const message = String(raw?.message || '').trim().slice(0, 500);
  return {
    status,
    message: message || defaultWorkspaceAccessMessage(status),
    reason: String(raw?.reason || '').trim().slice(0, 500),
    updatedAt: raw?.updatedAt || null,
  };
};

/**
 * Build the persisted settings value. Kept here so the owner route and any
 * future admin surface agree on the shape.
 */
export const writeWorkspaceAccess = (settings = {}, { status, message, reason, updatedBy }) => {
  const nextStatus = isWorkspaceAccessStatus(status)
    ? String(status).trim().toLowerCase()
    : WORKSPACE_ACCESS.ACTIVE;
  const nextMessage =
    nextStatus === WORKSPACE_ACCESS.ACTIVE
      ? ''
      : String(message || '').trim().slice(0, 500) ||
        defaultWorkspaceAccessMessage(nextStatus);
  return {
    ...(settings || {}),
    accessControl: {
      status: nextStatus,
      message: nextMessage,
      reason: nextStatus === WORKSPACE_ACCESS.ACTIVE ? '' : String(reason || '').trim().slice(0, 500),
      updatedAt: new Date().toISOString(),
      updatedBy: updatedBy || null,
    },
  };
};
