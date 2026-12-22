// @vitest-environment jsdom
//
// The hero preview is a still of the real workspace. The rail may switch
// panes, but the main pane has no controls: no search, filters, collapse,
// resize, row links or editor fields.
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import LandingDesk from '../v2/public/LandingDesk.jsx';

afterEach(cleanup);

const rail = () => within(screen.getByRole('navigation', { name: 'Workspace' }));

describe('landing desk preview', () => {
  it('renders the real Dashboard shell with a generic demo identity', () => {
    render(<LandingDesk />);

    expect(screen.getByText('Demo Review Workspace')).toBeTruthy();
    expect(screen.getByText('Jordan Lee')).toBeTruthy();
    expect(screen.getByText('The day hasn’t spoiled the ending, Jordan.')).toBeTruthy();
    expect(screen.getByText('Needs your review')).toBeTruthy();
    expect(screen.getByText('RO-1042')).toBeTruthy();
    expect(screen.queryByText(/PROSE Desk/)).toBeNull();
    expect(screen.queryByText(/Live workflow/)).toBeNull();
  });

  it('switches panes only from the rail', () => {
    render(<LandingDesk />);

    fireEvent.click(rail().getByRole('button', { name: 'Problem Inventory' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Inventory' })).toBeTruthy();
    expect(screen.getByText('EF-0003')).toBeTruthy();
    expect(screen.getAllByText('Published').length).toBeGreaterThan(0);
    expect(screen.getByText('Search problems')).toBeTruthy();

    fireEvent.click(rail().getByRole('button', { name: 'Inbox' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Inbox' })).toBeTruthy();
    expect(screen.getByText('Review requested by Maya Chen')).toBeTruthy();
    expect(screen.getByText('Open Problem')).toBeTruthy();

    fireEvent.click(rail().getByRole('button', { name: 'Exams' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Exams' })).toBeTruthy();
    expect(screen.getByText('Demo 2026 — Review Run')).toBeTruthy();
    expect(screen.getByText('JL-0001')).toBeTruthy();
    expect(screen.getByText('Digit squares')).toBeTruthy();
  });

  it('keeps the main pane inert on every surface', () => {
    const { container } = render(<LandingDesk />);
    const nav = screen.getByRole('navigation', { name: 'Workspace' });

    for (const surface of [
      'Inbox',
      'Problem Inventory',
      'Review Problems',
      'Exams',
      'Archive',
      'Leaderboard',
      'Discussions',
    ]) {
      fireEvent.click(rail().getByRole('button', { name: surface }));
      for (const button of screen.getAllByRole('button')) {
        expect(nav.contains(button)).toBe(true);
      }
      expect(screen.queryByRole('textbox')).toBeNull();
    }

    expect(screen.queryByRole('button', { name: /RO-1042/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /New Problem/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
    expect(container.querySelectorAll('.lp-live-app .v2-hub-row button')).toHaveLength(0);
    expect(container.querySelectorAll('.lp-live-app .v2-invx-row button')).toHaveLength(0);
    expect(container.querySelectorAll('.lp-live-app .v2-inbox-row button')).toHaveLength(0);
  });

  it('shows static review and write surfaces from the rail', () => {
    render(<LandingDesk />);

    fireEvent.click(rail().getByRole('button', { name: 'Review Problems' }));
    expect(rail().getByRole('button', { name: 'Review Problems' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByText('AC-0001')).toBeTruthy();
    expect(screen.getByText('Your response')).toBeTruthy();
    expect(screen.getByText('1025/4')).toBeTruthy();

    fireEvent.click(rail().getByRole('button', { name: 'Write Problem' }));
    expect(screen.getByText('Preview')).toBeTruthy();
    expect(screen.getAllByText('169').length).toBeGreaterThan(0);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('renders the pulled feature fragment without the workspace frame', () => {
    const { container } = render(<LandingDesk initialView="write" fragment />);

    expect(container.querySelector('.lp-live-app--fragment')).toBeTruthy();
    expect(container.querySelector('.v2-side')).toBeNull();
    expect(container.querySelector('.v2-hdr')).toBeNull();
    expect(container.querySelector('.lp-app-compose')).toBeTruthy();
    expect(screen.getByText('Preview')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('opens the archive, standings and discussions instead of a sign-in wall', () => {
    render(<LandingDesk />);

    fireEvent.click(rail().getByRole('button', { name: 'Archive' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Archive' })).toBeTruthy();
    expect(screen.getByText('A balanced ternary walk')).toBeTruthy();
    expect(screen.getByText('RO-0894')).toBeTruthy();
    expect(screen.queryByText(/signed-in workspace/i)).toBeNull();

    fireEvent.click(rail().getByRole('button', { name: 'Leaderboard' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Leaderboard' })).toBeTruthy();
    expect(screen.getByText('Maya Chen')).toBeTruthy();
    expect(screen.getByText('9,840')).toBeTruthy();
    expect(screen.queryByText(/signed-in workspace/i)).toBeNull();

    fireEvent.click(rail().getByRole('button', { name: 'Discussions' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Discussions' })).toBeTruthy();
    expect(screen.getByText('Round Planning & Test Organizers')).toBeTruthy();
    expect(screen.getByText(/I’d keep both equations/)).toBeTruthy();
    expect(screen.queryByText(/signed-in workspace/i)).toBeNull();
    expect(screen.queryByText(/team archive, standings and conversations/i)).toBeNull();
  });

  it('does not expose sidebar search or collapse controls', () => {
    render(<LandingDesk />);

    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /Search/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Collapse sidebar/ })).toBeNull();
    expect(screen.queryByRole('separator', { name: /Resize/ })).toBeNull();
  });
});
