// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

/* `useScoutEnabled` is what the chat drawer, the exam panel and any other
   non-shell Scout surface reads. Scout is on by default for a signed-in
   account; only the member's own preference can turn it off. */
const authState = vi.hoisted(() => ({ value: null }));

vi.mock('../utils/AuthContext.jsx', () => ({
  useOptionalAuth: () => authState.value,
}));

const { useScoutEnabled } = await import('../utils/scout.js');

function Probe() {
  const enabled = useScoutEnabled();
  return <span data-testid="state">{String(enabled)}</span>;
}

afterEach(() => {
  cleanup();
  authState.value = null;
});

describe('useScoutEnabled is on by default and follows the account switch', () => {
  it('is off with no auth provider at all', () => {
    authState.value = null;
    render(<Probe />);
    expect(screen.getByTestId('state').textContent).toBe('false');
  });

  it('is on for a signed-in account with no preference', () => {
    authState.value = { user: { email: 'fresh@verify.test', preferences: {} } };
    render(<Probe />);
    expect(screen.getByTestId('state').textContent).toBe('true');
  });

  it('stays on when workspace or role flags are false', () => {
    authState.value = {
      user: { preferences: {}, scoutWorkspaceEnabled: false, scoutRoleAllowed: false },
    };
    render(<Probe />);
    expect(screen.getByTestId('state').textContent).toBe('true');
  });

  it('is off when the server resolved scoutEnabled false', () => {
    authState.value = { user: { preferences: { scoutEnabled: false }, scoutEnabled: false } };
    render(<Probe />);
    expect(screen.getByTestId('state').textContent).toBe('false');
  });

  it('is off when the account preference is false', () => {
    authState.value = { user: { preferences: { scoutEnabled: false } } };
    render(<Probe />);
    expect(screen.getByTestId('state').textContent).toBe('false');
  });
});
