const KEY_PREFIX = "prose:home-intro:v1:";

const keyFor = (userId) => `${KEY_PREFIX}${userId || "anon"}`;

export function hasSeenHomeIntro(userId) {
  try {
    return window.localStorage.getItem(keyFor(userId)) === "1";
  } catch {
    return false;
  }
}

export function markHomeIntroSeen(userId) {
  try {
    window.localStorage.setItem(keyFor(userId), "1");
  } catch {
    /* storage can be unavailable; the intro simply plays again */
  }
}

/* Login calls this so the greeting plays on a new sign-in, not on every
   reload or every return from another page. */
export function resetHomeIntro(userId) {
  try {
    window.localStorage.removeItem(keyFor(userId));
  } catch {
    /* storage can be unavailable */
  }
}
