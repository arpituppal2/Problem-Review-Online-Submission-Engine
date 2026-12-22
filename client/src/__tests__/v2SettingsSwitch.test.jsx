// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { Toggle } from '../v2/pages/settings/SettingsControls.jsx';

afterEach(cleanup);

const settingsCss = readFileSync('src/v2/pages/Settings.css', 'utf8');

describe('Settings switches', () => {
  it('renders a button with a separate knob, not a filled square', () => {
    render(<Toggle on title="Require endorsements for Ready stage" />);

    const toggle = screen.getByRole('button', {
      name: 'Require endorsements for Ready stage',
    });
    expect(toggle.classList.contains('v2-settings-swi')).toBe(true);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(toggle.querySelector('span')).toBeTruthy();
  });

  it('keeps a 32 x 18 pill track and a centred 14px knob', () => {
    expect(settingsCss).toMatch(
      /\.v2-settings-swi::before\s*\{[^}]*width:\s*32px;[^}]*height:\s*18px;[^}]*border-radius:\s*999px;/s,
    );
    expect(settingsCss).toMatch(
      /\.v2-settings-swi\.on::before\s*\{[^}]*background:\s*var\(--accent\);/s,
    );
    expect(settingsCss).toMatch(
      /\.v2-settings-swi span\s*\{[^}]*left:\s*calc\(50% - 14px\);[^}]*width:\s*14px;[^}]*height:\s*14px;[^}]*border-radius:\s*50%;/s,
    );
    expect(settingsCss).not.toMatch(/max-height:\s*18px/);
  });

  it('keeps a 44px touch target around the visual track', () => {
    expect(settingsCss).toMatch(
      /@media \(pointer: coarse\)\s*\{\s*\.v2-app \.v2-settings-swi\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/s,
    );
  });
});
