// @vitest-environment jsdom
// The owner desk used to sit on its skeleton, or blank, while one read hung or
// failed. Every read is now bounded, the panel keeps whatever arrived, one
// automatic retry covers a blip, and the failure state offers Retry and Sign
// out instead of trapping the owner.

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));
const logout = vi.hoisted(() => vi.fn());

vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { name: 'Owner' }, logout }),
}));

expect.extend(jestDomMatchers);

import OwnerDesk from '../v2/pages/OwnerDesk.jsx';

const WORKSPACE = {
  id: 'w1',
  name: 'LAMT Test',
  slug: 'lamt-test',
  memberCount: 2,
  problemCount: 5,
  createdAt: '2026-01-01',
  deletionStatus: 'active',
  access: { status: 'active', message: '' },
  billing: { planId: 'free', status: 'active', cycle: 'monthly' },
  managers: [],
};

const renderDesk = () =>
  render(
    <MemoryRouter initialEntries={['/prose-owner']}>
      <Routes>
        <Route path="/prose-owner" element={<OwnerDesk />} />
        <Route path="/login" element={<div>Sign in screen</div>} />
      </Routes>
    </MemoryRouter>,
  );

const healthy = (url) => {
  if (url === '/prose-owner/workspaces') return Promise.resolve({ data: [WORKSPACE] });
  if (url === '/prose-owner/maintenance') return Promise.resolve({ data: { active: false } });
  if (url === '/prose-owner/pricing') return Promise.resolve({ data: { tiers: [] } });
  if (url === '/support/tickets') return Promise.resolve({ data: [] });
  return Promise.resolve({ data: [] });
};

describe('owner desk recovery', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    logout.mockClear();
  });

  it('recovers from one failed read without the owner touching anything', async () => {
    let workspaceCalls = 0;
    api.get.mockImplementation((url) => {
      if (url === '/prose-owner/workspaces') {
        workspaceCalls += 1;
        if (workspaceCalls === 1) {
          return Promise.reject(
            Object.assign(new Error('Bad gateway'), { response: { status: 502 } })
          );
        }
        return Promise.resolve({ data: [WORKSPACE] });
      }
      return healthy(url);
    });
    api.post.mockResolvedValue({ data: {} });

    renderDesk();

    await waitFor(() => expect(workspaceCalls).toBeGreaterThanOrEqual(2), { timeout: 9000 });
    await waitFor(() => expect(screen.getByText('LAMT Test')).toBeTruthy(), { timeout: 9000 });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('names the failure after the retry, and offers Retry and Sign out', async () => {
    api.get.mockRejectedValue(
      Object.assign(new Error('Bad gateway'), { response: { status: 502 } })
    );
    api.post.mockResolvedValue({ data: {} });

    renderDesk();

    const alert = await screen.findByRole('alert', {}, { timeout: 12000 });
    expect(alert).toHaveTextContent(/bad gateway|could not load/i);
    expect(screen.getByRole('button', { name: /^retry$/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^sign out$/i })).toBeTruthy();
  }, 20000);

  it('signs out from the error state instead of trapping the owner', async () => {
    api.get.mockRejectedValue(
      Object.assign(new Error('Service unavailable'), { response: { status: 503 } })
    );
    api.post.mockResolvedValue({ data: {} });
    logout.mockResolvedValue(undefined);

    renderDesk();

    await screen.findByRole('alert', {}, { timeout: 12000 });
    fireEvent.click(screen.getByRole('button', { name: /^sign out$/i }));

    await waitFor(() => expect(logout).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('Sign in screen')).toBeTruthy());
  }, 20000);

  it('issues a shareable recovery link from a workspace drawer', async () => {
    const resetUrl = 'https://prose.example/reset?token=member-link&recovery=owner';
    api.get.mockImplementation((url) => healthy(url));
    api.post.mockImplementation((url) =>
      url === '/prose-owner/workspaces/w1/account-recovery-link'
        ? Promise.resolve({ data: { resetUrl } })
        : Promise.resolve({ data: {} })
    );

    renderDesk();

    fireEvent.click(await screen.findByRole('button', { name: 'Manage LAMT Test' }));
    fireEvent.change(screen.getByLabelText('Registered member email'), {
      target: { value: 'member@test.dev' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create recovery link' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/prose-owner/workspaces/w1/account-recovery-link', {
        email: 'member@test.dev',
      })
    );
    expect((await screen.findByLabelText('Link to share with the member')).value).toBe(resetUrl);
    expect(screen.getByRole('button', { name: 'Copy recovery link' })).toBeTruthy();
    expect(screen.getByRole('status')).toHaveTextContent(/single-use; expires in one hour/i);
  });
});
