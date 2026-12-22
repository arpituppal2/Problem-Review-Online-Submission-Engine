// @vitest-environment jsdom
//
// Release-safety surfaces: the V2 router must stay behind the same global
// error boundary and maintenance lock as V1. The source contract proves the
// wrappers are mounted around the real routes; the render tests prove each
// wrapper still behaves when it is exercised directly.
import React from 'react';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({
  get: vi.fn(() => Promise.resolve({ data: { maintenance: true } })),
  post: vi.fn(() => Promise.resolve({ data: {} })),
}));

vi.mock('../utils/api.js', () => ({ default: api }));

import ErrorBoundary, { ErrorBoundaryRouteReset } from '../components/ErrorBoundary.jsx';
import MaintenanceGate from '../components/MaintenanceGate.jsx';

function ExplodingRoute() {
  throw new Error('release-safety test crash');
}

describe('V2 release safety surfaces', () => {
  beforeEach(() => {
    window.__proseMaintenance = false;
    api.get.mockClear();
    api.post.mockClear();
  });

  afterEach(() => {
    cleanup();
    window.__proseMaintenance = false;
    window.history.replaceState({}, '', '/');
    vi.restoreAllMocks();
  });

  it('mounts the maintenance gate and error boundary around V2Routes', () => {
    const candidates = [
      resolve(process.cwd(), 'client/src/v2/App.jsx'),
      resolve(process.cwd(), 'src/v2/App.jsx'),
    ];
    const sourcePath = candidates.find((candidate) => existsSync(candidate));
    expect(sourcePath).toBeTruthy();
    const source = readFileSync(sourcePath, 'utf8');
    const gate = source.indexOf('<MaintenanceGate>');
    const boundary = source.indexOf('<ErrorBoundary>');
    const routes = source.indexOf('<V2Routes />');

    expect(source).toContain("import ErrorBoundary");
    expect(source).toContain("import MaintenanceGate");
    expect(source).toContain('<ErrorBoundaryRouteReset />');
    expect(gate).toBeGreaterThan(-1);
    expect(boundary).toBeGreaterThan(gate);
    expect(routes).toBeGreaterThan(boundary);
  });

  it('renders the 500 recovery surface when a route throws', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <MemoryRouter>
        <ErrorBoundary>
          <ErrorBoundaryRouteReset />
          <ExplodingRoute />
        </ErrorBoundary>
      </MemoryRouter>
    );

    expect(await screen.findByRole('heading', { name: 'Internal server error' })).toBeTruthy();
    consoleError.mockRestore();
  });

  it.each(['/prose-owner', '/owner'])('keeps %s mounted through cold-start and warm events', (path) => {
    window.history.replaceState({}, '', path);
    const mounted = vi.fn();
    const unmounted = vi.fn();
    function OwnerDeskContent() {
      React.useEffect(() => {
        mounted();
        return unmounted;
      }, []);
      return <div>owner desk content</div>;
    }

    render(<ErrorBoundary><OwnerDeskContent /></ErrorBoundary>);

    act(() => window.dispatchEvent(new Event('prose:cold-start')));
    expect(screen.getByText('owner desk content')).toBeTruthy();
    expect(screen.queryByText(/server instance is starting up/i)).toBeNull();

    act(() => window.dispatchEvent(new Event('prose:server-warm')));
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(unmounted).not.toHaveBeenCalled();
  });

  it('locks the workspace while maintenance is active', () => {
    window.__proseMaintenance = true;
    render(
      <MemoryRouter initialEntries={['/home']}>
        <MaintenanceGate>
          <div>workspace content</div>
        </MaintenanceGate>
      </MemoryRouter>
    );

    expect(screen.getByText('P.R.O.S.E. is under maintenance')).toBeTruthy();
    expect(screen.queryByText('workspace content')).toBeNull();
  });

  it('keeps the owner sign-in escape reachable during maintenance', () => {
    window.__proseMaintenance = true;
    render(
      <MemoryRouter initialEntries={['/login']}>
        <MaintenanceGate>
          <div>sign-in form</div>
        </MaintenanceGate>
      </MemoryRouter>
    );

    expect(screen.getByText('sign-in form')).toBeTruthy();
  });
});
