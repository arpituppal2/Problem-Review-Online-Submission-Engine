import * as AuthContext from './AuthContext.jsx';
import { scoutEnabledForUser } from './scoutPrefs.js';

export { scoutEnabledFromPreferences, scoutUiEnabled, SCOUT_UI_ENABLED } from './scoutPrefs.js';

export const useScoutEnabled = () => {
  let auth = null;
  try {
    auth =
      typeof AuthContext.useOptionalAuth === 'function'
        ? AuthContext.useOptionalAuth()
        : null;
  } catch {
    /* A test harness can mock AuthContext without the optional reader. With
       no session there is no account, so the surface stays off. */
    auth = null;
  }
  return scoutEnabledForUser(auth?.user);
};
