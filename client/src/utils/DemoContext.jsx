import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import api, { getStoredToken, setStoredToken } from './api';

const DemoContext = createContext(null);

const DEMO_FLAG_KEY = 'prose-demo';
const DEMO_SESSION_KEY = 'prose-demo-session';
const DEMO_WELCOME_KEY = 'prose-demo-welcome-shown';
const DEMO_VISITOR_KEY = 'prose-demo-visitor';
const DEMO_SCOUT_STATE_PREFIX = 'prose-demo-scout-state:';

const demoVisitorId = () => {
  try {
    let id = localStorage.getItem(DEMO_VISITOR_KEY);
    if (!id) {
      id =
        globalThis.crypto?.randomUUID?.() ||
        `visitor-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(DEMO_VISITOR_KEY, id);
    }
    return id;
  } catch {
    return 'local';
  }
};

const demoScoutStateKey = () => `${DEMO_SCOUT_STATE_PREFIX}${demoVisitorId()}`;

/* Demo Scout threads and memories stay in this browser's local saved area.
   No shared server file or database row holds one visitor's demo data. */
const readLocalScoutState = () => {
  try {
    const raw = localStorage.getItem(demoScoutStateKey());
    const parsed = raw ? JSON.parse(raw) : null;
    return {
      threads: Array.isArray(parsed?.threads) ? parsed.threads : [],
      memories: Array.isArray(parsed?.memories) ? parsed.memories : [],
    };
  } catch {
    return { threads: [], memories: [] };
  }
};

const writeLocalScoutState = (snapshot) => {
  if (!snapshot || typeof snapshot !== 'object') return;
  try {
    localStorage.setItem(
      demoScoutStateKey(),
      JSON.stringify({
        threads: Array.isArray(snapshot.threads) ? snapshot.threads : [],
        memories: Array.isArray(snapshot.memories) ? snapshot.memories : [],
      })
    );
  } catch {}
};

const syncScoutStateFromServer = async () => {
  try {
    const response = await api.get('/demo/scout-state', { cache: false });
    const serverState = response?.data || {};
    const serverThreads = Array.isArray(serverState.threads) ? serverState.threads : [];
    const serverMemories = Array.isArray(serverState.memories) ? serverState.memories : [];
    const local = readLocalScoutState();
    if (!serverThreads.length && !serverMemories.length && (local.threads.length || local.memories.length)) {
      // The server restarted or created a fresh session: restore this visitor's
      // saved Scout state from the browser local area.
      await api.put('/demo/scout-state', { threads: local.threads, memories: local.memories });
      return;
    }
    if (serverThreads.length || serverMemories.length) {
      writeLocalScoutState({ threads: serverThreads, memories: serverMemories });
    }
  } catch {
    /* Offline or signed out: keep the browser's saved copy. */
  }
};

const readWelcomeShown = () => {
  try {
    return sessionStorage.getItem(DEMO_WELCOME_KEY) === 'true';
  } catch {
    return false;
  }
};

const readStoredSession = () => {
  try {
    const raw = sessionStorage.getItem(DEMO_SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

const writeStoredSession = (session) => {
  try {
    if (session) {
      sessionStorage.setItem(DEMO_FLAG_KEY, 'true');
      sessionStorage.setItem(DEMO_SESSION_KEY, JSON.stringify(session));
    } else {
      sessionStorage.removeItem(DEMO_FLAG_KEY);
      sessionStorage.removeItem(DEMO_SESSION_KEY);
    }
  } catch {}
};

/* Per-problem edit drafts are keyed to server ids, so after demo state resets
   they point at nothing (or at a different item) and are swept on demo entry.
   The authoring drafts (prose_write_item_draft / prose_write_problem_draft) are
   the visitor's own unsaved work, and Write Problem shows an explicit, dismissable
   resume banner — clearing them here silently destroyed "Save draft" for anyone
   testing in the demo. */
const clearDemoLocalDrafts = () => {
  try {
    Object.keys(localStorage)
      .filter((key) => key.startsWith('prose_draft_demo-') || key.startsWith('prose_draft_') || key.startsWith('prose_feedback_draft_'))
      .forEach((key) => localStorage.removeItem(key));
  } catch {}
};

const createDemoSession = async () => {
  const response = await api.post('/demo/session', { scoutState: readLocalScoutState() });
  return {
    token: response.data.token,
    user: response.data.user,
    organization: response.data.organization,
  };
};

export const DemoProvider = ({ children }) => {
  /* Boot invariant: a stored demo session is valid only while the stored API
     token IS the demo token. Any real sign-in writes a different token (every
     AuthContext token path exits demo first), so a mismatch means the demo
     session is stale — drop it instead of letting demo content hijack a real
     workspace on reload. A session with no token at all is equally stale:
     enterDemo always stores both together, so one without the other can only
     come from a half-cleared logout. */
  const [demoSession, setDemoSession] = useState(() => {
    const stored = readStoredSession();
    if (!stored?.token) return null;
    try {
      if (getStoredToken() !== stored.token) {
        writeStoredSession(null);
        return null;
      }
    } catch {
      return stored;
    }
    return stored;
  });
  const [demoWelcomeShown, setDemoWelcomeShown] = useState(readWelcomeShown);
  const isDemo = !!demoSession;
  const reqInterceptor = useRef(null);
  const resInterceptor = useRef(null);

  const removeDemoInterceptor = useCallback(() => {
    if (reqInterceptor.current !== null) {
      api.interceptors.request.eject(reqInterceptor.current);
      reqInterceptor.current = null;
    }
    if (resInterceptor.current !== null) {
      api.interceptors.response.eject(resInterceptor.current);
      resInterceptor.current = null;
    }
  }, []);

  const installDemoInterceptor = useCallback(() => {
    removeDemoInterceptor();

    reqInterceptor.current = api.interceptors.request.use((config) => {
      const originalUrl = config.url || '';
      if (originalUrl.startsWith('/demo/')) return config;
      if (originalUrl.startsWith('/public/')) return config;
      if (originalUrl.startsWith('/auth/')) return config;
      config.headers = {
        ...(config.headers || {}),
        'X-PROSE-Demo': 'server',
      };
      config.params = {
        __demoPath: originalUrl,
        ...(config.params || {}),
      };
      config.url = '/demo/proxy';
      return config;
    });

    // Retry demo proxy 500s once — transient server errors (e.g. Railway cold
    // start race) should not permanently block the demo UI.
    resInterceptor.current = api.interceptors.response.use(
      (response) => {
        const logicalPath = String(
          response?.config?.params?.__demoPath || response?.config?.url || ''
        );
        const method = String(response?.config?.method || 'get').toLowerCase();
        if (method !== 'get' && logicalPath.startsWith('/ai/scout')) {
          void syncScoutStateFromServer();
        }
        return response;
      },
      async (error) => {
        const config = error.config;
        const status = error.response?.status;
        const isProxyCall = config?.url === '/demo/proxy' || String(config?.url).includes('/demo/proxy');
        if (
          isProxyCall &&
          status === 500 &&
          !config.__demoRetried &&
          (config.method || 'get').toLowerCase() === 'get'
        ) {
          config.__demoRetried = true;
          await new Promise((resolve) => setTimeout(resolve, 800));
          return api(config);
        }
        // A 401 on a proxied call means the in-memory demo session expired or
        // the server restarted while the visitor still holds a session in
        // sessionStorage (i.e. they never signed out). Re-enter transparently
        // instead of surfacing the error — this is what previously left the
        // demo stuck on the cold-start screen.
        if (isProxyCall && status === 401 && !config.__demoReentered) {
          config.__demoReentered = true;
          try {
            const nextSession = await createDemoSession();
            writeStoredSession(nextSession);
            setStoredToken(nextSession.token);
            // The original request already carries the expired token in its
            // Authorization header, and the shared interceptor only fills that
            // header when it is absent. Replace it explicitly or the retry
            // repeats the same 401 and the page falls back to demo fixtures.
            return api({
              ...config,
              headers: { ...(config.headers || {}), Authorization: `Bearer ${nextSession.token}` },
            });
          } catch {
            return Promise.reject(error);
          }
        }
        return Promise.reject(error);
      }
    );
  }, [removeDemoInterceptor]);

  useLayoutEffect(() => {
    if (demoSession) {
      setStoredToken(demoSession.token);
      installDemoInterceptor();
      return;
    }
    removeDemoInterceptor();
  }, [demoSession, installDemoInterceptor, removeDemoInterceptor]);

  // Streaming Scout turns use a fetch helper outside the axios interceptor, so
  // also sync the browser's saved Scout state on hide and on a short interval.
  useEffect(() => {
    if (!demoSession) return undefined;
    const sync = () => void syncScoutStateFromServer();
    const timer = window.setInterval(sync, 8000);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') sync();
    };
    window.addEventListener('pagehide', sync);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pagehide', sync);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [demoSession]);

  const updateDemoSession = useCallback((updater) => {
    setDemoSession((current) => {
      const next = typeof updater === 'function' ? updater(current) : updater;
      writeStoredSession(next);
      if (next?.token) setStoredToken(next.token);
      return next;
    });
  }, []);

  const enterDemo = useCallback(async () => {
    removeDemoInterceptor();
    const nextSession = await createDemoSession();
    clearDemoLocalDrafts();
    writeStoredSession(nextSession);
    setStoredToken(nextSession.token);
    installDemoInterceptor();
    setDemoSession(nextSession);
    window.dispatchEvent(new Event('prose:auth-changed'));
    return nextSession;
  }, [installDemoInterceptor, removeDemoInterceptor]);

  const exitDemo = useCallback(() => {
    removeDemoInterceptor();
    writeStoredSession(null);
    setStoredToken(null);
    setDemoSession(null);
    window.dispatchEvent(new Event('prose:auth-changed'));
  }, [removeDemoInterceptor]);

  const markDemoWelcomeShown = useCallback(() => {
    setDemoWelcomeShown(true);
    try {
      sessionStorage.setItem(DEMO_WELCOME_KEY, 'true');
    } catch {}
  }, []);

  // Mirror a successful profile save onto the demo user object so surfaces
  // that read the auth user (sidebar chip, Settings) update immediately
  // without a /auth/me round trip (which cannot succeed with a demo token).
  const updateDemoUser = useCallback((patch) => {
    if (!patch || typeof patch !== 'object') return;
    updateDemoSession((current) => {
      if (!current?.user) return current;
      return {
        ...current,
        user: { ...current.user, ...patch },
        // Workspace saves arrive as a user patch too. Keep the session's
        // organization in step so Home and reloads read the new settings.
        organization: patch.organization
          ? { ...current.organization, ...patch.organization }
          : current.organization,
      };
    });
  }, [updateDemoSession]);

  const updateDemoOrganization = useCallback((patch) => {
    if (!patch || typeof patch !== 'object') return;
    updateDemoSession((current) => {
      if (!current?.organization) return current;
      return { ...current, organization: { ...current.organization, ...patch } };
    });
  }, [updateDemoSession]);

  const completeDemoOnboarding = useCallback(() => {
    updateDemoSession((current) => {
      if (!current?.user?.membership) return current;
      return {
        ...current,
        user: {
          ...current.user,
          membership: {
            ...current.user.membership,
            onboardingComplete: true,
          },
        },
      };
    });
  }, [updateDemoSession]);

  const value = useMemo(
    () => ({
      isDemo,
      demoSession,
      // The demo session keeps the workspace beside the user, but app surfaces
      // read `user.organization` (workspace settings, Home). Attach the live
      // organization so demo saves target a real id and updates stay visible.
      demoUser: demoSession?.user
        ? {
            ...demoSession.user,
            organization:
              demoSession.organization || demoSession.user.organization || null,
          }
        : null,
      demoOrganization: demoSession?.organization || null,
      demoWelcomeShown,
      markDemoWelcomeShown,
      enterDemo,
      exitDemo,
      completeDemoOnboarding,
      updateDemoUser,
      updateDemoOrganization,
    }),
    [completeDemoOnboarding, demoSession, demoWelcomeShown, markDemoWelcomeShown, enterDemo, exitDemo, isDemo, updateDemoUser, updateDemoOrganization]
  );

  return <DemoContext.Provider value={value}>{children}</DemoContext.Provider>;
};

export const useDemo = () => {
  const context = useContext(DemoContext);
  if (!context) throw new Error('useDemo must be used within DemoProvider');
  return context;
};

// Small presentational surfaces (Home) render in focused tests without the
// provider. They must fail closed to real mode, not throw.
export const useOptionalDemo = () => useContext(DemoContext);
