// Build rollback switch. Scout is on for every signed-in account by default;
// a member's own Scout preference is the only off switch.
export const SCOUT_UI_ENABLED = true;
export const scoutUiEnabled = () => SCOUT_UI_ENABLED === true;
export const scoutEnabledFromPreferences = (preferences) =>
  scoutUiEnabled() && preferences?.scoutEnabled !== false;
export const scoutEnabledForUser = (user) =>
  scoutUiEnabled() &&
  Boolean(user) &&
  user?.scoutEnabled !== false &&
  preferencesOptIn(user);
const preferencesOptIn = (user) => user?.preferences?.scoutEnabled !== false;
export const scoutSettingsAvailableForUser = (user) => scoutUiEnabled() && Boolean(user);

let accountEnabled = true;
export const setScoutAccountPreference = (preferences) => {
  accountEnabled = scoutEnabledFromPreferences(preferences);
};
export const scoutAccountEnabled = () => accountEnabled;
