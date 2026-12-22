import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import {
  BookOpen,
  ChevronsUpDown,
  LogOut,
  Monitor,
  Moon,
  Settings,
  Sun,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../utils/AuthContext.jsx';
import { getThemePreference, setThemePreference, THEME_SWAP_EVENT } from '../theme.js';
import { LATEST_UPDATES } from '../../data/latestUpdates.js';

const MENU_WIDTH = 280;

/**
 * Footer identity chip → one compact account menu. The chip already carries
 * the name and ELO, so the menu stays an action list: Docs, Settings, the
 * latest What's New preview and Sign out.
 */
export default function AccountMenu({
  name,
  collapsed = false,
  className = 'v2-me',
}) {
  const { logout } = useAuth() || {};
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [closing, setClosing] = useState(false);
  const [theme, setTheme] = useState(() => getThemePreference());
  const [anchor, setAnchor] = useState(null);
  const chipRef = useRef(null);
  const menuRef = useRef(null);
  const openRef = useRef(false);

  const finishClose = useCallback(() => {
    setMounted(false);
    setClosing(false);
  }, []);

  const openMenu = useCallback(() => {
    openRef.current = true;
    setMounted(true);
    setClosing(false);
    setOpen(true);
  }, []);

  const closeMenu = useCallback(() => {
    if (!openRef.current) return;
    openRef.current = false;
    setOpen(false);
    setClosing(true);
  }, []);

  // Keep the selection in sync when the theme changes outside this menu. The
  // menu's own clicks move the thumb immediately; the thumb carries its own
  // view-transition-name, so it slides in the same transition as the palette.
  useEffect(() => {
    const sync = () => setTheme(getThemePreference());
    window.addEventListener(THEME_SWAP_EVENT, sync);
    return () => window.removeEventListener(THEME_SWAP_EVENT, sync);
  }, []);

  // The portal stays mounted for the exit animation, then unmounts.
  useEffect(() => {
    if (!closing) return undefined;
    const timer = setTimeout(finishClose, 260);
    return () => clearTimeout(timer);
  }, [closing, finishClose]);

  useEffect(() => {
    if (!open) return undefined;
    const rect = chipRef.current?.getBoundingClientRect();
    if (rect) setAnchor({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom });
    const onDown = (event) => {
      if (chipRef.current?.contains(event.target)) return;
      if (menuRef.current?.contains(event.target)) return;
      closeMenu();
    };
    const onKey = (event) => {
      if (event.key === 'Escape') closeMenu();
    };
    const close = () => closeMenu();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown, { passive: true });
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
    };
  }, [open, closeMenu]);

  const go = (path) => {
    closeMenu();
    navigate(path);
  };

  const pickTheme = (pref) => {
    // The old snapshot must still show the old thumb. Move the selection from
    // inside the swap callback, after that snapshot exists and before the new
    // one is captured, so the thumb and palette transition together.
    setThemePreference(pref, () => {
      flushSync(() => setTheme(pref));
    });
  };

  const signOut = async () => {
    closeMenu();
    try {
      if (typeof logout === 'function') await logout();
    } catch {
      /* still leave */
    }
    navigate('/login', { replace: true });
  };

  const menu =
    mounted &&
    anchor &&
    createPortal(
      <div
        ref={menuRef}
        className={`v2-menu v2-corner-menu${closing ? ' is-closing' : ''}`}
        role="menu"
        aria-label="Account"
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget && closing) finishClose();
        }}
        style={{
          position: 'fixed',
          left: Math.max(
            8,
            Math.min(
              collapsed ? anchor.right + 6 : anchor.left,
              window.innerWidth - Math.min(MENU_WIDTH, window.innerWidth - 16) - 8,
            ),
          ),
          bottom: Math.max(8, window.innerHeight - anchor.top + 6),
          zIndex: 100,
          width: Math.min(MENU_WIDTH, window.innerWidth - 16),
        }}
      >
        <div className={`v2-menu__theme is-${theme}`} role="group" aria-label="Theme">
          <span className="v2-menu__theme__thumb" aria-hidden="true" />
          {[
            ['light', Sun, 'Light'],
            ['dark', Moon, 'Dark'],
            ['system', Monitor, 'Auto'],
          ].map(([id, Icon, label]) => (
            <button
              key={id}
              type="button"
              className={theme === id ? 'on' : ''}
              aria-pressed={theme === id}
              onClick={() => pickTheme(id)}
            >
              <Icon size={13} strokeWidth={1.6} />
              {label}
            </button>
          ))}
        </div>
        <hr />
        <a
          role="menuitem"
          className="v2-menu__mi"
          href="/help"
          target="_blank"
          rel="noopener noreferrer"
          onClick={closeMenu}
        >
          <BookOpen size={14} strokeWidth={1.6} /> Docs
        </a>
        <button type="button" role="menuitem" className="v2-menu__mi" onClick={() => go('/settings')}>
          <Settings size={14} strokeWidth={1.6} /> Settings
        </button>
        <div className="v2-menu__whats" role="group" aria-labelledby="v2-menu-whats">
          <span className="v2-menu__label" id="v2-menu-whats">What’s new</span>
          <div className="v2-menu__feed">
            {LATEST_UPDATES.map((title) => (
              <a
                key={title}
                role="menuitem"
                className="v2-menu__feed-item"
                href="/changelog"
                target="_blank"
                rel="noopener noreferrer"
                onClick={closeMenu}
              >
                {title}
              </a>
            ))}
            <a
              role="menuitem"
              className="v2-menu__feed-item is-all"
              href="/changelog"
              target="_blank"
              rel="noopener noreferrer"
              onClick={closeMenu}
            >
              Full changelog
            </a>
          </div>
        </div>
        <hr />
        <button type="button" role="menuitem" className="v2-menu__mi danger" onClick={signOut}>
          <LogOut size={14} strokeWidth={1.6} /> Sign out
        </button>
      </div>,
      document.body,
    );

  return (
    <>
      <button
        ref={chipRef}
        type="button"
        className={className}
        onClick={() => (openRef.current ? closeMenu() : openMenu())}
        aria-expanded={open}
        aria-haspopup="menu"
        title={name}
      >
        <span className="v2-me__logo" aria-hidden="true">
          <img src="/logo.jpg" alt="" width={16} height={16} />
        </span>
        <span className="who v2-it__lab">
          <b>{name}</b>
        </span>
        <ChevronsUpDown
          className="v2-me__chev"
          size={13}
          strokeWidth={1.7}
          aria-hidden="true"
        />
      </button>
      {menu}
    </>
  );
}
