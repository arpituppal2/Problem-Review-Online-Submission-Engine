import { canAccessExam, canAdministerContent, hasPermission } from './organization.js';

export const EXAM_ACCESS_ROLES = ['view', 'comment', 'edit', 'manage'];
export const EXAM_VISIBILITIES = ['workspace', 'staff', 'private'];

const ROLE_RANK = { view: 1, comment: 2, edit: 3, manage: 4 };
const asArray = (value) => (Array.isArray(value) ? value : []);
const text = (value) => (value == null ? '' : String(value));

/**
 * The ACL stored on Exam.access.
 *
 * `workspace` — every member with the exams page can open it.
 * `staff`     — admins and PROSE managers only (plus explicit collaborators).
 * `private`   — only the author, listed people, and listed subteams. Managers
 *               are deliberately NOT included: a private Power Round committee
 *               can exclude a manager who is not on that committee.
 *
 * Null/missing means the pre-sharing `workspace` behavior, so existing exams do
 * not disappear when this lands.
 */
export const normalizeExamAccess = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { visibility: 'workspace', collaborators: [], teams: [] };
  }

  const visibility = EXAM_VISIBILITIES.includes(value.visibility)
    ? value.visibility
    : 'workspace';

  const seenUsers = new Set();
  const collaborators = asArray(value.collaborators)
    .map((entry) => ({
      userId: text(entry?.userId),
      role: EXAM_ACCESS_ROLES.includes(entry?.role) ? entry.role : 'view',
    }))
    .filter((entry) => {
      if (!entry.userId || seenUsers.has(entry.userId)) return false;
      seenUsers.add(entry.userId);
      return true;
    });

  const seenTeams = new Set();
  const teams = asArray(value.teams)
    .map((entry) => ({
      teamId: text(entry?.teamId || entry?.subteamId || entry?.id),
      role: EXAM_ACCESS_ROLES.includes(entry?.role) ? entry.role : 'view',
    }))
    .filter((entry) => {
      if (!entry.teamId || seenTeams.has(entry.teamId)) return false;
      seenTeams.add(entry.teamId);
      return true;
    });

  return { visibility, collaborators, teams };
};

const strongestRole = (roles) => {
  let best = null;
  for (const role of roles) {
    if (!EXAM_ACCESS_ROLES.includes(role)) continue;
    if (!best || ROLE_RANK[role] > ROLE_RANK[best]) best = role;
  }
  return best;
};

export const collaboratorRole = (exam, userId) => {
  if (!userId) return null;
  const id = String(userId);
  const access = normalizeExamAccess(exam?.access);
  return access.collaborators.find((entry) => entry.userId === id)?.role || null;
};

/**
 * Direct collaborators and subteam grants are combined. If a person is both an
 * editor directly and a viewer through one of their teams, the stronger grant
 * wins (roles are additive, never subtractive).
 */
export const effectiveExamRole = (exam, userId, membership = null) => {
  if (!userId) return null;
  const id = String(userId);
  const access = normalizeExamAccess(exam?.access);
  const roles = [];
  const direct = access.collaborators.find((entry) => entry.userId === id)?.role;
  if (direct) roles.push(direct);
  const teamIds = new Set(asArray(membership?.subteamIds).map(text).filter(Boolean));
  for (const entry of access.teams) {
    if (teamIds.has(entry.teamId)) roles.push(entry.role);
  }
  return strongestRole(roles);
};

const manager = (membership, organization) => canAdministerContent(membership, organization);

export const canViewExam = ({ exam, userId, membership, organization }) => {
  if (!exam || !userId) return false;
  // The author always keeps their own paper, even when the workspace has
  // restricted exam access to a selected list that predates this exam.
  if (exam.authorId && String(exam.authorId) === String(userId)) return true;
  // An explicit person or subteam grant is a deliberate share and overrides
  // the older selected-exam scope.
  if (effectiveExamRole(exam, userId, membership)) return true;
  if (!canAccessExam(membership, organization, exam.id)) return false;

  const access = normalizeExamAccess(exam.access);
  if (access.visibility === 'workspace') return true;
  if (access.visibility === 'staff') return manager(membership, organization);
  // private: no manager bypass, on purpose.
  return false;
};

export const canEditExam = ({ exam, userId, membership, organization }) => {
  if (!canViewExam({ exam, userId, membership, organization })) return false;
  if (exam.authorId && String(exam.authorId) === String(userId)) return true;

  const role = effectiveExamRole(exam, userId, membership);
  if (role && ROLE_RANK[role] >= ROLE_RANK.edit) return true;

  const access = normalizeExamAccess(exam.access);
  if (access.visibility === 'private') return false;
  if (manager(membership, organization)) return true;
  return Boolean(hasPermission(membership, organization, 'exams.editAny'));
};

export const canManageExamAccess = ({ exam, userId, membership, organization }) => {
  if (!canViewExam({ exam, userId, membership, organization })) return false;
  if (exam.authorId && String(exam.authorId) === String(userId)) return true;

  const role = effectiveExamRole(exam, userId, membership);
  if (role === 'manage') return true;

  const access = normalizeExamAccess(exam.access);
  if (access.visibility === 'private') return false;
  if (manager(membership, organization)) return true;
  return Boolean(hasPermission(membership, organization, 'exams.manageAccess'));
};

export const canCommentExam = ({ exam, userId, membership, organization }) => {
  if (!canViewExam({ exam, userId, membership, organization })) return false;
  if (exam.authorId && String(exam.authorId) === String(userId)) return true;

  const role = effectiveExamRole(exam, userId, membership);
  if (role && ROLE_RANK[role] >= ROLE_RANK.comment) return true;

  const access = normalizeExamAccess(exam.access);
  if (access.visibility === 'workspace') return true;
  if (access.visibility === 'staff') return manager(membership, organization);
  return false;
};

/**
 * Capabilities and the effective role for the current viewer. The client uses
 * this to hide Edit / Manage access controls; it is not a substitute for the
 * server checks above.
 */
export const examViewerAccess = ({ exam, userId, membership, organization }) => {
  const access = normalizeExamAccess(exam?.access);
  const isAuthor = Boolean(exam?.authorId && String(exam.authorId) === String(userId));
  const role = isAuthor ? 'author' : effectiveExamRole(exam, userId, membership);
  const effectiveRole =
    role ||
    (access.visibility === 'staff' && manager(membership, organization) ? 'manage' : null) ||
    (access.visibility === 'workspace' ? 'view' : null);

  return {
    role: effectiveRole,
    visibility: access.visibility,
    legacy: exam?.access == null,
    canView: canViewExam({ exam, userId, membership, organization }),
    canEdit: canEditExam({ exam, userId, membership, organization }),
    canComment: canCommentExam({ exam, userId, membership, organization }),
    canManageAccess: canManageExamAccess({ exam, userId, membership, organization }),
  };
};

/** Public shape: user/team IDs and roles, never a storage key or token hash. */
export const serializeExamAccess = (exam) => {
  const access = normalizeExamAccess(exam?.access);
  return {
    visibility: access.visibility,
    collaborators: access.collaborators,
    teams: access.teams,
    legacy: exam?.access == null,
  };
};
