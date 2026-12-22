/** Server mirror of client capability presets. */

const PRESETS = {
  Writer: {
    write: 'Any',
    edit: 'Own',
    review: 'Any',
    seeSolutions: 'Own',
    manageExams: 'No',
    manageMembers: 'No',
    manageRoles: 'No',
    manageBilling: 'No',
    manageWorkspace: 'No',
  },
  Reviewer: {
    write: 'Any',
    edit: 'Own',
    review: 'Any',
    seeSolutions: 'Any',
    manageExams: 'No',
    manageMembers: 'No',
    manageRoles: 'No',
    manageBilling: 'No',
    manageWorkspace: 'No',
  },
  Director: {
    write: 'Any',
    edit: 'Any',
    review: 'Any',
    seeSolutions: 'Any',
    manageExams: 'Any',
    manageMembers: 'Any',
    manageRoles: 'Any',
    manageBilling: 'Any',
    manageWorkspace: 'Any',
  },
};

export function presetCaps(name) {
  return { ...(PRESETS[name] || PRESETS.Writer) };
}

// V1 roles are mapped at read time; custom roles live in the workspace
// settings as `{ id, name, caps }` and win over the preset for that seat.
const V1_ROLE_TO_PRESET = {
  owner: 'Director',
  admin: 'Director',
  prose_manager: 'Director',
  director: 'Director',
  reviewer: 'Reviewer',
  writer: 'Writer',
  contributor: 'Writer',
  member: 'Writer',
};

export function capsForMembership(membership, organization = null) {
  const role = String(membership?.role || '');
  if (role.startsWith('custom:')) {
    const id = role.slice('custom:'.length);
    const custom = (organization?.settings?.customRoles || []).find(
      (entry) => String(entry?.id) === id
    );
    if (custom?.caps && typeof custom.caps === 'object') {
      return { ...presetCaps('Writer'), ...custom.caps };
    }
  }
  return presetCaps(V1_ROLE_TO_PRESET[role] || 'Writer');
}

/**
 * The account's Scout switch.
 *
 * Scout is on for every account by default. Only an explicit `false` turns it
 * off for that person; workspace, platform and role controls do not disable
 * Scout. Anything else — missing preference, true, or a corrupt value — is on.
 */
export const scoutAccountOptedIn = (preferences) =>
  !(
    preferences &&
    typeof preferences === 'object' &&
    !Array.isArray(preferences) &&
    preferences.scoutEnabled === false
  );

