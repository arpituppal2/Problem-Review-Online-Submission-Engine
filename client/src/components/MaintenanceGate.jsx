import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import api from '../utils/api';

/*
  MaintenanceGate — hard client-side lock for the whole app.

  Mounted around <Routes> in App.jsx, so it covers every path: landing, deep
  links, live/portal surfaces, auth pages — there is no URL that renders the
  app underneath while the gate is active. The server independently enforces
  the same flag on every API route (503 MAINTENANCE_MODE), so the client
  screen is belt-and-suspenders: even a stale cached bundle flips to this
  screen the moment any API call bounces (see utils/api.js interceptor).

  Owner escape hatch: while the gate is up, the owner panel still works
  (server-side exemption) at /prose-owner — direct navigation there is
  rendered by this gate's OWN check below, since the gate overlays the
  router. When the owner flips maintenance off in the panel, the 5s poll
  releases the whole app within seconds.
*/
const POLL_MS = 5000;

const MaintenanceGate = ({ children }) => {
  // Initialize from any earlier interceptor signal so a flip that happened
  // before mount already renders locked.
  const [maintenance, setMaintenance] = useState(window.__proseMaintenance === true);
  // Location-aware: mounted inside BrowserRouter, so every navigation (e.g. a
  // /prose-owner visitor being bounced to /login) re-evaluates the exemption
  // immediately instead of waiting for the next poll.
  const location = useLocation();
  // Paths the lock screen never covers: the owner panel, and the sign-in pages.
  // Login has to stay renderable or the gate has no exit — the panel is behind
  // a session, the owner's token expires, and the redirect to /login would land
  // on this very lock screen with no way through. The server already exempts
  // /api/auth/login and /api/prose-owner for the same reason.
  const isOwnerReachablePath =
    location.pathname.startsWith('/prose-owner') ||
    location.pathname.startsWith('/owner') ||
    location.pathname === '/login' ||
    location.pathname === '/forgot-password' ||
    location.pathname === '/reset';

  useEffect(() => {
    let cancelled = false;
    let timer = null;

    const check = async () => {
      try {
        const res = await api.get('/public/maintenance', { timeout: 8000 });
        const active = res?.data?.maintenance;
        if (typeof active === 'boolean') {
          window.__proseMaintenance = active;
          if (!cancelled) {
            setMaintenance(active);
            if (active) {
              timer = setTimeout(check, POLL_MS);
            }
          }
        }
      } catch {
        // Network/server error: keep current state. If maintenance was active,
        // continue polling to detect recovery; otherwise do not schedule polls.
        if (!cancelled && window.__proseMaintenance) {
          timer = setTimeout(check, POLL_MS);
        }
      }
    };

    const on = () => {
      if (cancelled) return;
      setMaintenance(true);
      window.__proseMaintenance = true;
      if (timer) clearTimeout(timer);
      timer = setTimeout(check, POLL_MS);
    };

    const off = () => {
      if (cancelled) return;
      setMaintenance(false);
      window.__proseMaintenance = false;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    window.addEventListener('prose:maintenance-on', on);
    window.addEventListener('prose:maintenance-off', off);

    // Initial single check on mount to discover initial status
    check();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener('prose:maintenance-on', on);
      window.removeEventListener('prose:maintenance-off', off);
    };
  }, []);

  // Owner panel stays reachable during maintenance (the server exempts
  // /api/prose-owner too) so maintenance can be switched off from the panel.

  if (maintenance && !isOwnerReachablePath) {
    return (
      <div
        role="status"
        aria-live="polite"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 2147483000,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--color-bg, #0e1013)',
          color: 'var(--color-text, #e8eaed)',
          fontFamily: 'var(--font-body)',
        }}
      >
        <div style={{ textAlign: 'center', maxWidth: 420, padding: '2rem' }}>
          <div
            style={{
              fontSize: 'var(--text-xs)',
              letterSpacing: '0.35em',
              textTransform: 'uppercase',
              color: 'var(--color-text-muted, #9aa0a6)',
              marginBottom: '1.1rem',
            }}
          >
            P.R.O.S.E.
          </div>
          <div
            style={{
              width: 26,
              height: 26,
              margin: '0 auto 1.2rem',
              border: '2px solid var(--color-border, #2a2e33)',
              borderTopColor: 'var(--color-accent, #2774AE)',
              borderRadius: '50%',
              animation: 'spin 1.2s linear infinite',
            }}
            aria-hidden="true"
          />
          <h1 style={{ fontSize: 'var(--text-lg)', fontWeight: 600, margin: '0 0 0.5rem' }}>
            P.R.O.S.E. is under maintenance
          </h1>
          <p style={{ fontSize: 'var(--text-sm)', lineHeight: 1.6, color: 'var(--color-text-muted, #9aa0a6)', margin: 0 }}>
            We&apos;ll be back shortly.
          </p>
          <a
            href="/login"
            style={{
              display: 'inline-block',
              marginTop: '1.5rem',
              fontSize: 'var(--text-xs)',
              color: 'var(--color-text-muted, #9aa0a6)',
              textDecoration: 'underline',
              textUnderlineOffset: '3px',
            }}
          >
            Owner sign in
          </a>
        </div>
      </div>
    );
  }

  return children;
};

export default MaintenanceGate;
