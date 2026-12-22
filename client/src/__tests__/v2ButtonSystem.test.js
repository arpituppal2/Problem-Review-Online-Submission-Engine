import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const buttonSystem = readFileSync('src/styles/button-system.css', 'utf8');
const legacy = readFileSync('src/styles/index.css', 'utf8');
const home = readFileSync('src/v2/pages/Home.css', 'utf8');

describe('Button language', () => {
  it('never lets a button label or its children carry bold weight', () => {
    expect(buttonSystem).toContain('font-weight: 400 !important;');
    expect(buttonSystem).toMatch(/\)\s*\*\s*\{\s*font-weight:\s*400 !important;/s);
    expect(legacy).toMatch(
      /\.btn,[\s\S]*?font-weight:\s*400;[\s\S]*?border-radius:\s*7px;/,
    );
  });

  it('gives text actions the Type A corner', () => {
    expect(buttonSystem).toMatch(
      /\.btn,[\s\S]*?\.v2-set-btn,[\s\S]*?\.v2-hdr-new-btn,[\s\S]*?\.v2-auth-demo-btn\s*\{\s*border-radius:\s*var\(--r\) !important;/s,
    );
  });

  it('reserves the Type B full edge for the login hero, not the Inbox actions', () => {
    expect(buttonSystem).toMatch(
      /\.v2-auth-card--login-screen :is\([\s\S]*?\)\s*\{\s*border-radius:\s*var\(--r-full\)/s,
    );
    expect(buttonSystem).not.toMatch(/\.v2-inbox \.v2-inbox-open/);
  });

  it('uses the circular C1 treatment for the Dashboard filter', () => {
    expect(home).toMatch(
      /\.v2-hub-filter__summary\s*\{[^}]*border:\s*var\(--hairline\) solid var\(--edge-line\);[^}]*border-radius:\s*50%;/s,
    );
  });

  it('does not reset rounded corners on focused controls', () => {
    expect(legacy).not.toMatch(/[^{}]*:focus-visible[^{}]*\{[^}]*border-radius:\s*inherit/s);
  });
});
