// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const auth = vi.hoisted(() => ({
  user: {
    id: 'u1',
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.com',
    preferences: {},
    scoutEnabled: false,
    scoutWorkspaceEnabled: false,
  },
  applyUserPatch: vi.fn(),
  logout: vi.fn(),
}));

const theme = vi.hoisted(() => ({
  getThemePreference: vi.fn(() => 'light'),
  setThemePreference: vi.fn(),
  applyTheme: vi.fn(),
  resolveTheme: vi.fn((preference) => (preference === 'dark' ? 'dark' : 'light')),
  THEME_SWAP_EVENT: 'prose:theme-swapped',
}));

vi.mock('../v2/theme.js', () => theme);
vi.mock('../utils/api.js', () => ({ default: { patch: vi.fn() } }));
vi.mock('../utils/AuthContext.jsx', () => ({ useAuth: () => auth }));
vi.mock('../utils/DemoContext.jsx', () => ({ useDemo: () => ({ isDemo: false }) }));
vi.mock('../v2/shell/Header.jsx', () => ({
  default: ({ crumbs }) => <div>{crumbs}</div>,
}));

import Settings from '../v2/pages/Settings.jsx';
import { CODE_APPEARANCE_EVENT } from '../utils/codeAppearanceEvent.js';

const storage = new Map();

function installStorage() {
  vi.stubGlobal('localStorage', {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
    clear: () => storage.clear(),
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  storage.clear();
  installStorage();
  vi.clearAllMocks();
});

function openAppearance() {
  return render(
    <MemoryRouter initialEntries={['/settings?section=Appearance']}>
      <Settings />
    </MemoryRouter>
  );
}

describe('Settings appearance', () => {
  it('edits the appearance selected by the theme tiles', async () => {
    openAppearance();

    expect(screen.getByText('Light appearance')).toBeTruthy();
    expect(screen.getByLabelText('Accent hex value').value).toBe('#2774AE');
    expect(screen.getByLabelText('Sidebar color hex value').value).toBe('#F5F3F9');
    expect(screen.getByLabelText('Main area color hex value').value).toBe('#FCFCFD');
    expect(document.querySelector('.v2-theme-tag')).toBeNull();
    expect(screen.queryByText(/Accent, background and contrast/)).toBeNull();
    expect(screen.queryByText(/System currently resolves/)).toBeNull();

    fireEvent.change(screen.getByLabelText('Contrast'), { target: { value: '60' } });
    fireEvent.change(screen.getByLabelText('Sidebar color hex value'), {
      target: { value: '#EEF1F7' },
    });
    fireEvent.change(screen.getByLabelText('Main area color hex value'), {
      target: { value: '#FFFFFF' },
    });
    const stored = JSON.parse(localStorage.getItem('prose:v2-appearance'));
    expect(stored.light.contrast).toBe(60);
    expect(stored.light.sidebar).toBe('#EEF1F7');
    expect(stored.light.background).toBe('#FFFFFF');
    expect(stored.dark).toBeNull();
    expect(document.querySelector('.v2-theme-tag')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    expect(theme.setThemePreference).toHaveBeenCalledTimes(1);
    expect(theme.setThemePreference).toHaveBeenCalledWith('dark', expect.any(Function));
    expect(theme.applyTheme).not.toHaveBeenCalled();
    act(() => theme.setThemePreference.mock.calls[0][1]());
    expect(screen.getByText('Dark appearance')).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByLabelText('Accent hex value').value).toBe('#4D9FDC')
    );
  });

  it('keeps the default palette saved when contrast returns to 30', () => {
    openAppearance();

    fireEvent.change(screen.getByLabelText('Contrast'), { target: { value: '60' } });
    fireEvent.change(screen.getByLabelText('Contrast'), { target: { value: '30' } });

    // At 30 the palette must stay saved, but it is the default palette again,
    // so Reset has nothing left to clear.
    const stored = JSON.parse(localStorage.getItem('prose:v2-appearance'));
    expect(stored.light).toEqual({
      accent: '#2774AE',
      sidebar: '#F5F3F9',
      background: '#FCFCFD',
      contrast: 30,
    });
    expect(document.querySelector('.v2-theme-reset').disabled).toBe(true);
  });

  it('renders Reset and a return to 30 with the same values', () => {
    openAppearance();

    fireEvent.change(screen.getByLabelText('Contrast'), { target: { value: '60' } });
    fireEvent.click(document.querySelector('.v2-theme-reset'));

    const resetState = JSON.parse(localStorage.getItem('prose:v2-appearance')).light;
    expect(resetState).toEqual({
      accent: '#2774AE',
      sidebar: '#F5F3F9',
      background: '#FCFCFD',
      contrast: 30,
    });
    expect(document.querySelector('.v2-theme-reset').disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('Contrast'), { target: { value: '29' } });
    expect(document.querySelector('.v2-theme-reset').disabled).toBe(false);
    fireEvent.change(screen.getByLabelText('Contrast'), { target: { value: '30' } });

    expect(JSON.parse(localStorage.getItem('prose:v2-appearance')).light).toEqual(
      resetState,
    );
    expect(document.querySelector('.v2-theme-reset').disabled).toBe(true);
  });

  it('offers the real code themes, auto variants, and full type range', () => {
    openAppearance();

    const themes = [...document.querySelectorAll('#v2-code-theme option')].map(
      (option) => option.textContent,
    );
    expect(themes).toEqual([
      'Match interface',
      'Linear Auto',
      'Linear Light',
      'Linear Dark',
      'GitHub Auto',
      'GitHub Light',
      'GitHub Dark',
      'Solarized Light',
      'Solarized Dark',
    ]);
    expect(
      screen.queryByText('Theme, size and weight for every LaTeX, TikZ and exam source editor.'),
    ).toBeNull();

    const sizes = [...document.querySelectorAll('#v2-code-size option')].map(
      (option) => option.textContent,
    );
    expect(sizes).toEqual(
      Array.from({ length: 13 }, (_, index) => `${index + 8} px`),
    );
    const weights = [...document.querySelectorAll('#v2-code-weight option')].map(
      (option) => option.textContent,
    );
    expect(weights).toEqual(['Regular', 'Semibold', 'Bold']);

    fireEvent.change(screen.getByLabelText('Font size'), {
      target: { value: '20' },
    });
    fireEvent.change(screen.getByLabelText('Font weight'), {
      target: { value: '700' },
    });
    expect(JSON.parse(localStorage.getItem('prose:v2-code'))).toMatchObject({
      size: 20,
      weight: 700,
    });
  });

  it('applies a new code font size and notifies mounted editors to remeasure', () => {
    openAppearance();
    const remeasure = vi.fn();
    window.addEventListener(CODE_APPEARANCE_EVENT, remeasure);
    try {
      fireEvent.change(screen.getByLabelText('Font size'), {
        target: { value: '9' },
      });
      expect(remeasure).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText('Font size').value).toBe('9');
      expect(document.documentElement.style.getPropertyValue('--code-font-size')).toBe('9px');
      expect(document.documentElement.style.getPropertyValue('--code-font-weight')).toBe('400');
    } finally {
      window.removeEventListener(CODE_APPEARANCE_EVENT, remeasure);
      document.documentElement.style.removeProperty('--code-font-size');
      document.documentElement.style.removeProperty('--code-font-weight');
    }
  });

  it('does not render the removed density, brief, commit, or contrast-footer controls', () => {
    openAppearance();

    for (const text of [
      'Display Density',
      'Comfortable',
      'Compact',
      'Daily brief on Home',
      'Suggest commit messages',
      'Reset to OLED black.',
    ]) {
      expect(screen.queryByText(text)).toBeNull();
    }
    expect(screen.queryByText('OLED')).toBeNull();
    expect(screen.queryByText(/Body \d/)).toBeNull();
    expect(document.querySelector('.v2-theme-foot')).toBeNull();
  });
});
