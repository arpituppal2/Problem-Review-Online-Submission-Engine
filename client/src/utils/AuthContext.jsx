import { createContext, useCallback, useContext, useState, useEffect, useRef } from 'react';
import api, {
  beginFreshSession,
  getStoredToken,
  setStoredToken,
  isStoredSessionFresh,
  recordSessionActivity,
} from './api';
import { useDemo } from './DemoContext';

const AuthContext = createContext(null);

/* ── Client-side cache for /auth/me — avoids redundant network requests ── */
const AUTH_CACHE_TTL = 30_000; // 30 seconds
let authCache = { data: null, timestamp: 0 };

const isCacheFresh = () => Date.now() - authCache.timestamp < AUTH_CACHE_TTL;
const invalidateAuthCache = () => {
  authCache = { data: null, timestamp: 0 };
};

export const AuthProvider = ({ children }) => {
  const [realUser, setRealUser] = useState(null);
  const [loading, setLoading] = useState(true);
  // Every document load starts from zero: api.js drops the in-memory token and
  // clears the session cookie, and nothing is loaded from storage. Hold the
  // first auth check until that has happened, or a reload could briefly paint
  // (or fetch as) the previous session.
  const [sessionReady, setSessionReady] = useState(false);
  const checkInFlight = useRef(false);

  /* Consume demo context — safe because DemoProvider wraps AuthProvider in App.jsx */
  const { isDemo, demoUser, completeDemoOnboarding, exitDemo, updateDemoUser } = useDemo();

  /* The user exposed to the rest of the app */
  const user = isDemo ? demoUser : realUser;

  useEffect(() => {
    let cancelled = false;
    beginFreshSession().finally(() => {
      if (!cancelled) setSessionReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  /* A bfcache restore brings the page back. Check if the session is still
     fresh (within 15 minutes of departure). If expired, drop the session.
     If still fresh, touch activity and check auth. */
  useEffect(() => {
    const onPageShow = (event) => {
      if (!event.persisted || isDemo) return;
      if (!isStoredSessionFresh()) {
        invalidateAuthCache();
        setStoredToken(null);
        setRealUser(null);
        setLoading(false);
        api.post('/auth/logout', { scope: 'device' }).catch(() => {});
        window.dispatchEvent(new Event('prose:auth-changed'));
      } else {
        recordSessionActivity(true);
        checkAuth();
      }
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, [isDemo]);

  /* ── 15-minute departure & idle session tracking ────────────────────────
     Active user interactions refresh the session's lastActive timestamp.
     When leaving (tab hidden / navigating away), we record the departure time.
     When returning or while idle, if > 15 minutes have elapsed, auto-logout. */
  useEffect(() => {
    if (isDemo || !realUser) return;

    const handleUserActivity = () => {
      if (isStoredSessionFresh()) {
        recordSessionActivity();
      }
    };

    const handleVisibilityOrDeparture = () => {
      if (document.visibilityState === 'hidden') {
        if (isStoredSessionFresh()) {
          recordSessionActivity(true);
        }
      } else if (document.visibilityState === 'visible') {
        if (!isStoredSessionFresh()) {
          invalidateAuthCache();
          setStoredToken(null);
          setRealUser(null);
          setLoading(false);
          api.post('/auth/logout', { scope: 'device' }).catch(() => {});
          window.dispatchEvent(new Event('prose:auth-changed'));
        } else {
          recordSessionActivity(true);
        }
      }
    };

    const handleUnload = () => {
      if (isStoredSessionFresh()) {
        recordSessionActivity(true);
      }
    };

    const idleCheckInterval = setInterval(() => {
      if (!isStoredSessionFresh()) {
        console.log('[AuthContext] Session expired in idle check interval!');
        invalidateAuthCache();
        setStoredToken(null);
        setRealUser(null);
        setLoading(false);
        api.post('/auth/logout', { scope: 'device' }).catch(() => {});
        window.dispatchEvent(new Event('prose:auth-changed'));
      }
    }, 2000); // Check every 2s

    window.addEventListener('mousedown', handleUserActivity, { passive: true });
    window.addEventListener('keydown', handleUserActivity, { passive: true });
    window.addEventListener('scroll', handleUserActivity, { passive: true });
    window.addEventListener('touchstart', handleUserActivity, { passive: true });
    document.addEventListener('visibilitychange', handleVisibilityOrDeparture);
    window.addEventListener('pagehide', handleUnload);
    window.addEventListener('beforeunload', handleUnload);

    return () => {
      clearInterval(idleCheckInterval);
      window.removeEventListener('mousedown', handleUserActivity);
      window.removeEventListener('keydown', handleUserActivity);
      window.removeEventListener('scroll', handleUserActivity);
      window.removeEventListener('touchstart', handleUserActivity);
      document.removeEventListener('visibilitychange', handleVisibilityOrDeparture);
      window.removeEventListener('pagehide', handleUnload);
      window.removeEventListener('beforeunload', handleUnload);
    };
  }, [isDemo, realUser]);

  useEffect(() => {
    if (!sessionReady) return;
    /* Skip the /auth/me check when entering demo mode — we don't need it */
    if (isDemo) {
      setLoading(false);
      return;
    }
    if (!getStoredToken()) {
      setRealUser(null);
      setLoading(false);
      return;
    }
    checkAuth();
  }, [isDemo, sessionReady]);

  /* A request rejected with INVALID_TOKEN means the stored session is dead
     (expired, revoked, or issued for a different environment). api.js
     broadcasts it; drop the token and the user so the route guards fall back
     to /login instead of pages painting a raw "Invalid token" error. Demo
     sessions are exempt — the live API rejects the demo token by design. */
  useEffect(() => {
    const onSessionInvalid = () => {
      if (isDemo) return;
      invalidateAuthCache();
      setStoredToken(null);
      setRealUser(null);
      setLoading(false);
    };
    window.addEventListener('prose:session-invalid', onSessionInvalid);
    return () => window.removeEventListener('prose:session-invalid', onSessionInvalid);
  }, [isDemo]);

  const checkAuth = async (force = false) => {
    /* Demo mode has no real session: /auth/me would 401 with the demo token,
       and the 401 handler clears the stored token — which forces a demo
       re-entry and discards the in-memory state (including just-saved
       profile photos). The demo user comes from DemoContext, so there is
       nothing to fetch here. */
    if (isDemo) {
      setLoading(false);
      return;
    }
    /* Return cached response if fresh — avoids hitting the server */
    if (!force && isCacheFresh() && authCache.data) {
      setRealUser(authCache.data);
      setLoading(false);
      return;
    }
    if (force) invalidateAuthCache();

    /* Prevent concurrent in-flight requests */
    if (checkInFlight.current) return;
    checkInFlight.current = true;

    setLoading(true);
    try {
      const response = await api.get('/auth/me');
      const userData = response.data.user;
      authCache = { data: userData, timestamp: Date.now() };
      setRealUser(userData);
      window.dispatchEvent(new Event('prose:auth-changed'));
    } catch (error) {
      invalidateAuthCache();
      if (error.response?.status === 401) setStoredToken(null);
      setRealUser(null);
    } finally {
      setLoading(false);
      checkInFlight.current = false;
    }
  };

  const login = async (email, password, tournamentCode, joinToken) => {
    if (isDemo) exitDemo();
    invalidateAuthCache();
    const response = await api.post('/auth/login', {
      email,
      password,
      ...(tournamentCode ? { tournamentCode } : {}),
      ...(joinToken ? { joinToken } : {}),
    });
    // E1 migration gate: legacy accounts without a Supabase identity get a
    // forcePasswordReset payload (no token). Never store undefined as the
    // token — that silently logs the user out and leaves them in a redirect
    // loop with no explanation.
    if (response.data.forcePasswordReset) {
      const err = new Error('PASSWORD_RESET_REQUIRED');
      err.response = { data: response.data, status: 200 };
      throw err;
    }
    setStoredToken(response.data.token);
    setRealUser(response.data.user);
    window.dispatchEvent(new Event('prose:auth-changed'));
    return response.data;
  };

  // Passkey express login mints the identical 7-day app JWT as a password
  // login, so it shares the exact same storage + user handling — no
  // parallel session path. (Passkey spec: 2026-10-08-passkey-design.md)
  const consumePasskeySession = async (session) => {
    if (isDemo) exitDemo();
    invalidateAuthCache();
    if (!session?.token) {
      throw new Error('Passkey login did not return a session.');
    }
    setStoredToken(session.token);
    setRealUser(session.user ?? null);
    window.dispatchEvent(new Event('prose:auth-changed'));
    return session;
  };

  const register = async (userData) => {
    if (isDemo) exitDemo();
    invalidateAuthCache();
    const response = await api.post('/auth/register', userData);
    if (response.data.token) {
      setStoredToken(response.data.token);
      setRealUser(response.data.user);
      window.dispatchEvent(new Event('prose:auth-changed'));
    }
    return response.data;
  };

  const verifyRegistration = async ({ challenge, code }) => {
    if (isDemo) exitDemo();
    invalidateAuthCache();
    const response = await api.post('/auth/verify-registration', { challenge, code });
    if (response.data.token) {
      setStoredToken(response.data.token);
      setRealUser(response.data.user);
      window.dispatchEvent(new Event('prose:auth-changed'));
    }
    return response.data;
  };

  const resendRegistration = async (challenge) => {
    const response = await api.post('/auth/resend-registration', { challenge });
    return response.data;
  };

  const createOrganization = async (organizationData) => {
    if (isDemo) exitDemo();
    invalidateAuthCache();
    const response = await api.post('/auth/create-organization', organizationData);
    // V2 OTP gate: the email path returns a challenge (no session yet) until
    // the code is verified; the Google/verified path returns a session here.
    if (response.data.token) {
      setStoredToken(response.data.token);
      setRealUser(response.data.user);
      window.dispatchEvent(new Event('prose:auth-changed'));
    }
    return response.data;
  };

  // Consume the create-org challenge with the emailed OTP; grants the session
  // and auto-creates the first tournament.
  const verifyCreateOrganization = async ({ challenge, code }) => {
    if (isDemo) exitDemo();
    invalidateAuthCache();
    const response = await api.post('/auth/verify-create-org', { challenge, code });
    if (response.data.token) {
      setStoredToken(response.data.token);
      setRealUser(response.data.user);
      window.dispatchEvent(new Event('prose:auth-changed'));
    }
    return response.data;
  };

  // Re-issue the OTP for an in-flight create-org challenge.
  const resendCreateOrganization = async (challenge) => {
    const response = await api.post('/auth/resend-create-org', { challenge });
    return response.data;
  };

  const logout = async () => {
    invalidateAuthCache();
    try {
      if (isDemo) {
        exitDemo();
      } else {
        await api.post('/auth/logout');
      }
    } catch {
      window.dispatchEvent(new Event('prose:session-revocation-failed'));
    } finally {
      setStoredToken(null);
      setRealUser(null);
      window.dispatchEvent(new Event('prose:auth-changed'));
    }
  };


  // F6 — switch the active workspace. Server validates membership; the new
  // user payload (with the new active organization) replaces the cached one.
  const switchOrg = async (organizationId) => {
    if (isDemo) return { user };
    invalidateAuthCache();
    const response = await api.patch('/auth/active-org', { organizationId });
    setRealUser(response.data.user);
    window.dispatchEvent(new Event('prose:auth-changed'));
    return response.data;
  };

  const completeOnboarding = async () => {
    if (isDemo) {
      completeDemoOnboarding?.();
      return { user };
    }

    setRealUser((current) => {
      if (!current?.membership) return current;
      return {
        ...current,
        membership: { ...current.membership, onboardingComplete: true },
      };
    });

    try {
      invalidateAuthCache();
      const response = await api.patch('/auth/onboarding', { onboardingComplete: true });
      setRealUser(response.data.user);
      window.dispatchEvent(new Event('prose:auth-changed'));
      return response.data;
    } catch (error) {
      invalidateAuthCache();
      await checkAuth();
      throw error;
    }
  };

  // Merge a partial user update (e.g. the rating returned by a review submit)
  // without refetching the whole session.
  const applyUserPatch = useCallback((patch) => {
    if (!patch) return;
    if (isDemo) {
      updateDemoUser(patch);
      return;
    }
    setRealUser((current) => {
      if (!current) return current;
      const next = { ...current, ...patch };
      // Keep the short-lived /auth/me cache in step with the patch. Otherwise
      // a navigation within the cache window can reintroduce the old rating.
      authCache = { data: next, timestamp: Date.now() };
      return next;
    });
  }, [isDemo, updateDemoUser]);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        consumePasskeySession,
        register,
        verifyRegistration,
        resendRegistration,
        createOrganization,
        verifyCreateOrganization,
        resendCreateOrganization,
        logout,
        checkAuth,
        completeOnboarding,
        switchOrg,
        applyUserPatch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
};

// Gate helpers (Scout) also render in small component tests without an
// AuthProvider. They must fail closed to the build flag, not throw.
export const useOptionalAuth = () => useContext(AuthContext);
