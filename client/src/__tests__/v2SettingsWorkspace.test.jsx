// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('../utils/api.js', () => ({ default: api }));

import SettingsMembers from '../v2/pages/settings/SettingsMembers.jsx';
import SettingsPermissions from '../v2/pages/settings/SettingsPermissions.jsx';
import SettingsWorkspaceSecurity from '../v2/pages/settings/SettingsWorkspaceSecurity.jsx';

afterEach(cleanup);

beforeEach(() => {
  vi.clearAllMocks();
  api.post.mockResolvedValue({ data: {} });
  api.patch.mockResolvedValue({ data: {} });
  api.delete.mockResolvedValue({ data: {} });
  api.get.mockImplementation((url) => {
    if (url === '/workspace/members') {
      return Promise.resolve({
        data: [
          {
            id: 'm1',
            role: 'prose_manager',
            status: 'approved',
            createdAt: '2026-01-02T00:00:00.000Z',
            user: {
              id: 'u1',
              firstName: 'Jordan',
              lastName: 'Lee',
              email: 'jordan@example.com',
              initials: 'JL',
              lastActiveAt: new Date().toISOString(),
            },
          },
          {
            id: 'm2',
            role: 'contributor',
            status: 'pending',
            createdAt: '2026-02-03T00:00:00.000Z',
            user: {
              id: 'u2',
              firstName: 'Devon',
              lastName: 'Smith',
              email: 'devon@example.com',
              initials: 'DS',
            },
          },
        ],
      });
    }
    if (url === '/subteams') {
      return Promise.resolve({
        data: {
          subteams: [
            {
              id: 'team-1',
              name: 'Algebra',
              description: 'Algebra and number theory',
              color: '#8b5cf6',
              createdAt: '2025-08-22T00:00:00.000Z',
              members: [{ id: 'tm1', userId: 'u1', role: 'admin', roleLabel: 'Director' }],
              memberCount: 1,
              roleOptions: [
                { id: 'contributor', label: 'Writer' },
                { id: 'admin', label: 'Director' },
              ],
            },
          ],
        },
      });
    }
    if (url === '/workspace/roster') {
      return Promise.resolve({
        data: [{ userId: 'u1', name: 'Jordan Lee', initials: 'JL' }],
      });
    }
    if (url === '/workspace/roles') {
      return Promise.resolve({
        data: {
          rolePolicy: {
            roles: [
              {
                id: 'admin',
                label: 'Director',
                description: 'Run content, members and workspace settings',
                badgeColor: '#8C6D00',
                rank: 80,
                protected: false,
                permissions: { actions: { 'members.view': true } },
              },
            ],
          },
          permissionCatalog: [
            { key: 'members.view', group: 'Members', label: 'View members' },
            { key: 'problems.deleteAny', group: 'Problems', label: 'Delete any problem' },
          ],
          pageKeys: ['inventory'],
          protectedPermissions: [],
        },
      });
    }
    if (url === '/workspace/code') {
      return Promise.resolve({ data: { tournamentCode: 'JOIN-2026' } });
    }
    if (url === '/workspace/join-link') {
      return Promise.resolve({ data: { token: 'opaque-join-token' } });
    }
    return Promise.resolve({ data: [] });
  });
});

describe('Workspace settings pages', () => {
  it('renders the member directory with teams and applications', async () => {
    render(<MemoryRouter><SettingsMembers /></MemoryRouter>);
    expect(await screen.findByText('Jordan Lee')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Jordan Lee' }).getAttribute('href')).toBe('/users/u1');
    expect(screen.getByText('jordan@example.com')).toBeTruthy();
    expect(screen.getByText('Algebra')).toBeTruthy();
    expect(screen.getByText('Devon Smith')).toBeTruthy();
    expect(screen.getByText('Applications')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Invite' })).toBeTruthy();
  });

  it('opens a member editor from the row unless the click lands on a control', async () => {
    render(<MemoryRouter><SettingsMembers /></MemoryRouter>);
    expect(await screen.findByText('Jordan Lee')).toBeTruthy();

    fireEvent.click(screen.getByText('jordan@example.com'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Member details')).toBeTruthy();
    expect(within(dialog).getByText('jordan@example.com')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(screen.getByLabelText('Role for Jordan Lee'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('edits a member role and team membership from the pencil', async () => {
    render(<MemoryRouter><SettingsMembers /></MemoryRouter>);
    expect(await screen.findByText('Jordan Lee')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Edit Jordan Lee' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Workspace role for Jordan Lee'), {
      target: { value: 'contributor' },
    });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Algebra' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith('/workspace/members/m1', { role: 'contributor' })
    );
    await waitFor(() =>
      expect(api.delete).toHaveBeenCalledWith('/subteams/team-1/members/tm1')
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('keeps the demo roster when the demo API returns an empty member list', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/workspace/members') return Promise.resolve({ data: [] });
      if (url === '/subteams') return Promise.resolve({ data: { subteams: [] } });
      return Promise.resolve({ data: [] });
    });
    render(<MemoryRouter><SettingsMembers isDemo /></MemoryRouter>);
    expect(await screen.findByText('Jordan Lee')).toBeTruthy();
    expect(screen.getByText('Devon Smith')).toBeTruthy();
    expect(screen.getAllByText('Algebra').length).toBeGreaterThan(0);
    expect(
      screen.queryByText('Manage who can write, review and run work in this workspace.')
    ).toBeNull();
  });

  it('edits and saves role, page and exam access through the real policy endpoint', async () => {
    render(<SettingsPermissions />);
    expect(await screen.findByText('Director')).toBeTruthy();
    expect(screen.queryByText('Control what each workspace role can do. Changes apply to everyone with that role.')).toBeNull();
    expect(screen.queryByText('Choose what this role can do across the workspace.')).toBeNull();

    const select = screen.getByLabelText('View members for Director');
    expect(select.value).toBe('allowed');
    fireEvent.change(select, { target: { value: 'none' } });

    const pageSelect = screen.getByLabelText('Inventory page access for Director');
    expect(pageSelect.value).toBe('none');
    fireEvent.change(pageSelect, { target: { value: 'allowed' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    expect(api.patch.mock.calls[0][0]).toBe('/workspace/roles');
    const saved = api.patch.mock.calls[0][1].rolePolicy.roles[0];
    expect(saved.permissions.actions['members.view']).toBe(false);
    expect(saved.permissions.pages.inventory).toBe(true);
    expect(saved.permissions.examAccess).toEqual({ mode: 'all', examIds: [] });
  });

  it('creates a custom role with its own permissions', async () => {
    render(<SettingsPermissions />);
    expect(await screen.findByText('Director')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'New role' }));
    fireEvent.change(screen.getByLabelText('Role name'), { target: { value: 'Program chair' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create role' }));
    expect(screen.getByRole('tab', { name: 'Program chair' })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Delete any problem for Program chair'), {
      target: { value: 'allowed' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    const roles = api.patch.mock.calls[0][1].rolePolicy.roles;
    const created = roles.find((role) => role.id === 'program_chair');
    expect(created).toBeTruthy();
    expect(created.permissions.actions['problems.deleteAny']).toBe(true);
  });

  it('keeps special manager permissions separate and asks for confirmation before granting one', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<SettingsPermissions />);
    expect(await screen.findByText('Director')).toBeTruthy();

    const specialSelect = screen.getByLabelText('Manage plan and billing for Director');
    const specialGroup = specialSelect.closest('.v2-perm-group');
    expect(specialGroup.textContent).toContain('Special manager permissions');
    expect(specialGroup.textContent).not.toContain('View members');
    expect(
      screen.getByLabelText('View members for Director').closest('.v2-perm-group').textContent
    ).not.toContain('Manage plan and billing');

    fireEvent.change(specialSelect, { target: { value: 'allowed' } });
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Manage plan and billing for Director').value).toBe('none');

    confirmSpy.mockReturnValue(true);
    fireEvent.change(screen.getByLabelText('Manage plan and billing for Director'), {
      target: { value: 'allowed' },
    });
    expect(screen.getByLabelText('Manage plan and billing for Director').value).toBe('allowed');

    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    const saved = api.patch.mock.calls[0][1].rolePolicy.roles[0];
    expect(saved.permissions.actions['workspace.billing']).toBe(true);
    confirmSpy.mockRestore();
  });

  it('adds an approved email domain to workspace security', async () => {
    api.patch.mockResolvedValueOnce({
      data: { id: 'org-1', allowedEmailDomains: ['university.edu', 'school.edu'] },
    });
    render(
      <SettingsWorkspaceSecurity
        organization={{ id: 'org-1', allowedEmailDomains: ['university.edu'], tournamentCode: 'ABC123' }}
      />
    );
    expect(screen.getByText('university.edu')).toBeTruthy();
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/workspace/code'));
    fireEvent.click(screen.getByRole('button', { name: 'Reveal' }));
    expect(screen.getByText('JOIN-2026')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Email domain'), { target: { value: '@school.edu' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add domain' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    expect(api.patch).toHaveBeenCalledWith('/organizations/org-1/settings', {
      allowedEmailDomains: ['university.edu', 'school.edu'],
    });
    expect(await screen.findByText('school.edu')).toBeTruthy();
  });

  it('copies a join link token that never contains the team code', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    render(
      <SettingsWorkspaceSecurity
        organization={{ id: 'org-1', allowedEmailDomains: [], tournamentCode: 'ABC123' }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Copy join link' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = writeText.mock.calls[0][0];
    expect(copied).toContain('/join?join=opaque-join-token');
    expect(copied).not.toContain('JOIN-2026');
    expect(copied).not.toContain('/join?code=');
  });
});
