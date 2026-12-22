// T3 — subteam permission model.
//
// Design constraint (plan): subteams extend the existing role-policy system
// (ROLE_ACTIONS / DEFAULT_ROLE_POLICY / getRoleDefinition in organization.js)
// — there is NO parallel permission system. A SubteamMember.role is a role ID
// from the org's role policy; its effective permissions resolve exactly the
// way an OrganizationMembership role does.
//
// Management of subteams (create/update/delete, member administration) is
// gated by the org-level content/admin permissions, same as any other org
// content object.

import {
  canAdministerContent,
  getRoleDefinition,
  getOrganizationRolePolicy,
  ROLE_ACTION_KEYS,
} from './organization.js';
import { readEncrypted } from './security.js';

// Role-scoped permission check inside a subteam: the member's subteam role
// (e.g. 'admin', 'contributor') resolves through the org role policy.
//   hasSubteamPermission(subteam, member, org, 'content.manage')
// Returns false for pending/nonexistent memberships.
export const hasSubteamPermission = (subteam, subteamMember, organization, permission) => {
  if (!subteam || !subteamMember || !permission) return false;
  if (subteamMember.subteamId !== subteam.id) return false;
  const roleDefinition = getRoleDefinition(subteamMember.role || 'contributor', organization);
  const actions = roleDefinition.permissions?.actions || {};
  return !!actions[permission];
};

// Manager-level control over a subteam (create/edit/delete, member admin).
// Mirrors canAdministerContent: org managers / content.manage holders.
export const canManageSubteam = (membership, organization = null) =>
  canAdministerContent(membership, organization);

// Full subteam payload for API responses: resolved role permissions included
// so the client never has to re-derive them. Emails are encrypted fields —
// they reach the wire only for the viewer themself or staff (0b, phase 2).
export const serializeSubteam = (
  subteam,
  organization = null,
  viewerUserId = null,
  viewerCanAdmin = false
) => {
  if (!subteam) return null;
  const members = (subteam.members || []).map((m) => {
    const roleDefinition = getRoleDefinition(m.role || 'contributor', organization);
    const isSelf = m.userId === viewerUserId;
    return {
      id: m.id,
      userId: m.userId,
      role: roleDefinition.id,
      roleLabel: roleDefinition.label,
      roleRank: roleDefinition.rank,
      badgeColor: roleDefinition.badgeColor,
      createdAt: m.createdAt,
      user: m.user
        ? {
            id: m.user.id,
            firstName: readEncrypted(m.user, 'firstName', 'firstNameCiphertext', m.user.firstName || ''),
            lastName: readEncrypted(m.user, 'lastName', 'lastNameCiphertext', m.user.lastName || ''),
            initials: m.user.initials,
            email:
              viewerCanAdmin || isSelf
                ? readEncrypted(m.user, 'email', 'emailCiphertext', m.user.email || '')
                : null,
          }
        : null,
    };
  });
  const rolePolicy = getOrganizationRolePolicy(organization);
  return {
    id: subteam.id,
    organizationId: subteam.organizationId,
    name: subteam.name,
    description: subteam.description || '',
    color: subteam.color || null,
    createdAt: subteam.createdAt,
    updatedAt: subteam.updatedAt,
    memberCount: members.length,
    members,
    roleOptions: rolePolicy.roles.map((r) => ({
      id: r.id,
      label: r.label,
      description: r.description,
      badgeColor: r.badgeColor,
    })),
  };
};

export const SUBTEAM_INCLUDE = {
  members: {
    include: {
      user: {
        select: {
          id: true,
          firstName: true,
          firstNameCiphertext: true,
          lastName: true,
          lastNameCiphertext: true,
          initials: true,
          email: true,
          emailCiphertext: true,
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  },
};

export { ROLE_ACTION_KEYS };
