// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

expect.extend(jestDomMatchers);

const mocks = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn() },
  passkey: {
    fetchPasskeyLoginOptions: vi.fn(),
    isPasskeySupported: vi.fn(() => false),
    verifyPasskeyLogin: vi.fn(),
    markPasskeyEnrolledOnDevice: vi.fn(),
  },
  auth: { login: vi.fn(), consumePasskeySession: vi.fn() },
}));

vi.mock('../utils/api.js', () => ({ default: mocks.api }));
vi.mock('../utils/passkey.js', () => mocks.passkey);
vi.mock('../utils/AuthContext.jsx', () => ({ useAuth: () => mocks.auth }));
vi.mock('../v2/authPreload.js', () => ({
  warmAuthenticatedChunks: vi.fn(),
  warmLandingData: vi.fn(),
}));

import Login from '../v2/pages/Login.jsx';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.api.post.mockResolvedValue({ data: { exists: true } });
  mocks.api.get.mockResolvedValue({ data: { valid: true } });
  mocks.passkey.fetchPasskeyLoginOptions.mockResolvedValue(null);
  mocks.passkey.isPasskeySupported.mockReturnValue(false);
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => cleanup());

function renderLogin() {
  render(
    React.createElement(MemoryRouter, { initialEntries: ['/login'] }, React.createElement(Login))
  );
}

describe('Login team code field', () => {
  it('hides the team code by default and toggles visibility with the eye button', () => {
    renderLogin();
    const input = screen.getByLabelText('Team code');
    expect(input).toHaveAttribute('type', 'password');

    fireEvent.click(screen.getByRole('button', { name: 'Show team code' }));
    expect(input).toHaveAttribute('type', 'text');

    fireEvent.click(screen.getByRole('button', { name: 'Hide team code' }));
    expect(input).toHaveAttribute('type', 'password');
  });

  it('hides the team code again when the flow moves to the password step', async () => {
    renderLogin();
    fireEvent.change(screen.getByLabelText('Team code'), { target: { value: 'TEAM1' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'member@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show team code' }));
    expect(screen.getByLabelText('Team code')).toHaveAttribute('type', 'text');

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByLabelText('Team code')).toHaveAttribute('type', 'password')
    );
  });
});
