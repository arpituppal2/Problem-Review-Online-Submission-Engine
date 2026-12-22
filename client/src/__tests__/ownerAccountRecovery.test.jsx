// @vitest-environment jsdom

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('../utils/api.js', () => ({ default: api }));

expect.extend(jestDomMatchers);

import Reset from '../v2/pages/Reset.jsx';

const renderReset = () =>
  render(
    <MemoryRouter initialEntries={['/reset?token=owner-link-token&recovery=owner']}>
      <Routes>
        <Route path="/reset" element={<Reset />} />
      </Routes>
    </MemoryRouter>,
  );

afterEach(() => {
  cleanup();
  api.post.mockReset();
});

describe('owner-issued account recovery', () => {
  it('verifies registered email before collecting both replacement credentials', async () => {
    api.post.mockImplementation(async (path) => {
      if (path === '/auth/account-recovery/inspect') {
        return { data: { valid: true, workspaceName: 'LAMT Practice', emailHint: 'm••••@example.com' } };
      }
      if (path === '/auth/account-recovery/request-code') {
        return { data: { message: 'Verification code sent.' } };
      }
      if (path === '/auth/account-recovery/verify-code') {
        return { data: { recoverySessionToken: 'verified-session' } };
      }
      if (path === '/auth/account-recovery/complete') {
        return { data: { message: 'Password and team code updated.' } };
      }
      throw new Error(`Unexpected request: ${path}`);
    });

    renderReset();

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/auth/account-recovery/inspect', { token: 'owner-link-token' })
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Send verification code' }));
    await screen.findByText('Verification code sent.');

    fireEvent.change(screen.getByLabelText('6-digit email code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify email' }));

    await screen.findByLabelText('New team code');
    fireEvent.change(screen.getByLabelText('New team code'), { target: { value: 'new-team-42' } });
    fireEvent.change(screen.getByLabelText('Confirm team code'), { target: { value: 'new-team-42' } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'new-password-42' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'new-password-42' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update password and team code' }));

    await screen.findByText('Password and team code updated.');
    expect(api.post).toHaveBeenCalledWith('/auth/account-recovery/request-code', { token: 'owner-link-token' });
    expect(api.post).toHaveBeenCalledWith('/auth/account-recovery/verify-code', {
      token: 'owner-link-token',
      code: '123456',
    });
    expect(api.post).toHaveBeenCalledWith('/auth/account-recovery/complete', {
      recoverySessionToken: 'verified-session',
      newPassword: 'new-password-42',
      confirmPassword: 'new-password-42',
      teamCode: 'NEW-TEAM-42',
      confirmTeamCode: 'NEW-TEAM-42',
    });
  });
});
