      /*
        Set the stored theme before the first paint. React applies it from an
        effect (components/theme.jsx), which is after the fonts and the root
        render have already painted — so a dark-mode reload showed a light
        frame first and then flipped, the same flash the toggle used to show.
        Mirrors readStoredThemeMode() exactly: `prose_theme` supports 'light',
        'dark', and 'system' (syncing with prefers-color-scheme).
      */
      (function () {
        try {
          var stored = JSON.parse(localStorage.getItem('prose_theme'));
          var systemDark = Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);

          /* Public marketing and auth routes are light-only, except the dark
             landing. Mirrors the first segments of PUBLIC_PATHS in
             client/src/utils/surfaceModes.js — keep the two in sync. Their
             frame has to land here, before first paint; resolving the saved/OS
             theme first flashed the wrong canvas until React mounted and the
             route-level lock ran. */
          var publicRoots = {
            '': 1, about: 1, changelog: 1, contact: 1, 'create-organization': 1,
            'create-team': 1, demo: 1, docs: 1, 'forgot-password': 1, help: 1,
            join: 1, login: 1, pending: 1, pricing: 1,
            reset: 1, 'reset-password': 1, security: 1, signup: 1, register: 1,
            privacy: 1, terms: 1
          };
          var path = (window.location.pathname || '/').replace(/\/+$/, '') || '/';
          var isLanding = path === '/';
          var isPublic = Boolean(publicRoots[path.split('/')[1] || '']) || path === '/onboarding/create';
          var root = document.documentElement;
          /* Marketing routes use their own smaller UI-font cuts so the landing
             never requests the full workspace faces. Set this before the Vite
             stylesheet is parsed; ThemeRouteSync keeps it current in-app. */
          root.dataset.fontSurface =
            path === '/' || path === '/demo' ? 'marketing' : '';

          /* V2 workspace is dark-first. If no explicit light or reading theme is
             stored, workspace pages default to dark mode. */
          var v2Stored = localStorage.getItem('prose:theme');
          var v2Pref = (v2Stored === 'system' || v2Stored === 'light' || v2Stored === 'dark' || v2Stored === 'reading')
            ? v2Stored
            : 'dark';
          var v2Resolved = isLanding
            ? 'dark'
            : isPublic
            ? 'light'
            : (v2Pref === 'light'
                ? 'light'
                : v2Pref === 'reading'
                  ? 'reading'
                  : (v2Pref === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
          root.dataset.theme = v2Resolved;
          root.classList.toggle('dark', v2Resolved === 'dark');
          root.dataset.themeMode = v2Pref;

          // V2 stores derived Light and Dark variables alongside the picker
          // values. Applying the matching set here avoids a flash of the base
          // palette before React's route sync runs.
          if (!isPublic) {
            var appearanceCss = JSON.parse(localStorage.getItem('prose:v2-appearance-css') || 'null');
            var customTheme = appearanceCss && typeof appearanceCss === 'object'
              ? appearanceCss[root.dataset.theme]
              : null;
            if (!customTheme && root.dataset.theme === 'dark') {
              customTheme = JSON.parse(localStorage.getItem('prose:v2-theme-css') || 'null');
            }
            if (customTheme && typeof customTheme === 'object') {
              for (var prop in customTheme) {
                if (
                  Object.prototype.hasOwnProperty.call(customTheme, prop) &&
                  prop.indexOf('--') === 0 &&
                  (typeof customTheme[prop] === 'string' || typeof customTheme[prop] === 'number')
                ) {
                  root.style.setProperty(prop, customTheme[prop]);
                }
              }
            }
          }
        } catch (e) {
          /* Private mode / blocked storage: the provider still sets it later. */
        }
      })();
