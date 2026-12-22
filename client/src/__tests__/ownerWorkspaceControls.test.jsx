// @vitest-environment jsdom
// The owner desk must expose the controls the owner uses to respond to a
// red-team workspace: grant a plan, pause or soft-ban with an unlock message,
// and delete support spam.

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { name: 'Owner' }, logout: vi.fn() }),
}));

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
  managers: [{ membershipId: 'm1', email: 'manager@example.org', status: 'approved' }],
};

const TICKET = {
  id: 't1',
  subject: 'Spam inquiry',
  body: 'Repeated test submission',
  status: 'open',
  createdAt: '2026-11-13T00:00:00.000Z',
};

describe('owner workspace controls', () => {
  beforeEach(() => {
    void api.get.mockImplementation((url) => {
      if (url === '/prose-owner/workspaces') return Promise.resolve({ data: [WORKSPACE] });
      if (url === '/prose-owner/maintenance') return Promise.resolve({ data: { active: false } });
      if (url === '/prose-owner/pricing') {
        return Promise.resolve({
          data: {
            tiers: [
              { id: 'free', name: 'Sandbox' },
              { id: 'pro', name: 'National' },
            ],
          },
        });
      }
      if (url === '/support/tickets') return Promise.resolve({ data: [TICKET] });
      if (url === '/prose-owner/ai-audit') {
        return Promise.resolve({ data: { entries: [], activeSuspensions: [] } });
      }
      return Promise.resolve({ data: [] });
    });
    void api.patch.mockImplementation((url, body) => {
      if (String(url).endsWith('/plan')) {
        return Promise.resolve({
          data: { ...WORKSPACE, billing: { ...WORKSPACE.billing, planId: body.planId } },
        });
      }
      if (String(url).endsWith('/access')) {
        return Promise.resolve({
          data: { ...WORKSPACE, access: { status: body.status, message: body.message || '' } },
        });
      }
      return Promise.resolve({ data: WORKSPACE });
    });
    void api.post.mockResolvedValue({ data: { delivered: 1 } });
    void api.delete.mockResolvedValue({ data: {} });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('saves a manual plan grant and a soft-ban unlock message', async () => {
    render(
      <MemoryRouter>
        <OwnerDesk />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /manage lamt test/i }));

    fireEvent.change(screen.getByLabelText('Plan'), { target: { value: 'pro' } });
    fireEvent.click(screen.getByRole('button', { name: /save plan grant/i }));
    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith(
        '/prose-owner/workspaces/w1/plan',
        expect.objectContaining({ planId: 'pro', overrideStripeGuard: true }),
      ),
    );
    await screen.findByText('Plan grant saved.');

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.change(screen.getByLabelText('Access'), { target: { value: 'banned' } });
    fireEvent.change(screen.getByLabelText('Message members see'), {
      target: { value: 'Ask the owner for an unlock.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /apply restriction/i }));

    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith(
        '/prose-owner/workspaces/w1/access',
        expect.objectContaining({ status: 'banned', message: 'Ask the owner for an unlock.' }),
      ),
    );
    expect(confirm).toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('deletes a support inquiry from the owner desk', async () => {
    render(
      <MemoryRouter>
        <OwnerDesk />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /^support$/i }));
    expect(await screen.findByText('Spam inquiry')).toBeTruthy();

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/support/tickets/t1'));
    confirm.mockRestore();
  });
});
