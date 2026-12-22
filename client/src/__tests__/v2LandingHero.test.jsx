// @vitest-environment jsdom
//
// The hero rotates its audience phrase in place and never puts marketing
// chrome around the real workspace preview.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import MarketingLanding from '../v2/public/MarketingLanding.jsx';

const renderHero = () =>
  render(
    <MemoryRouter>
      <MarketingLanding />
    </MemoryRouter>
  );

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete window.matchMedia;
});

describe('landing hero rotator', () => {
  it('cycles the audience phrase in place without reflowing the heading', () => {
    const { container } = renderHero();
    const rotate = container.querySelector('.lp-hero__rotate');

    expect(rotate.getAttribute('aria-label')).toBe('for competition teams');
    expect(container.querySelector('.lp-hero__rotate-for').textContent).toBe('for');
    expect(container.querySelector('.lp-hero__rotate-item').textContent).toBe(
      'competition teams'
    );
    // One phrase occupies the line at a time: a slid track paints its outgoing
    // noun outside the line box, through the heading's first line.
    expect(container.querySelectorAll('.lp-hero__rotate-item')).toHaveLength(1);
    expect(container.querySelectorAll('.lp-hero__title-line')).toHaveLength(2);

    act(() => {
      vi.advanceTimersByTime(3200);
    });
    expect(rotate.className).toContain('is-fading');

    act(() => {
      vi.advanceTimersByTime(260);
    });

    expect(rotate.getAttribute('aria-label')).toBe('for Olympiad teams');
    expect(container.querySelector('.lp-hero__rotate-item').textContent).toBe('Olympiad teams');
    expect(rotate.className).not.toContain('is-fading');
  });

  it('holds the first phrase when motion is reduced', () => {
    window.matchMedia = vi.fn(() => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }));

    const { container } = renderHero();
    act(() => {
      vi.advanceTimersByTime(9000);
    });

    expect(container.querySelector('.lp-hero__rotate').getAttribute('aria-label')).toBe(
      'for competition teams'
    );
  });

  it('puts the workspace directly under the hero with no fake window chrome', () => {
    const { container } = renderHero();

    expect(screen.queryByText(/PROSE Desk/)).toBeNull();
    expect(screen.queryByText(/Riverside Invitational 2026/)).toBeNull();
    expect(screen.queryByText(/Try the desk/)).toBeNull();
    expect(screen.queryByText(/See the full workflow/)).toBeNull();
    expect(screen.queryByText('Arpit')).toBeNull();
    expect(container.querySelector('.lp-hero__app .v2-app')).toBeTruthy();
    expect(
      within(container.querySelector('.lp-hero__app')).getByText('Demo Review Workspace')
    ).toBeTruthy();
    expect(container.textContent).toContain('Jordan');
  });

  it('renders the public page light, with no ambient glow or preview instructions', () => {
    const { container } = renderHero();

    expect(container.querySelector('.v2-public').getAttribute('data-theme')).toBe('light');
    expect(container.querySelector('.lp-close__ambient-spot')).toBeNull();
    expect(container.querySelector('.lp-desk__hint')).toBeNull();
    expect(screen.queryByText(/Live preview/)).toBeNull();
  });

  it('keeps the weekly update section free of category chrome', () => {
    const { container } = renderHero();

    expect(screen.queryByText('Continuous Velocity')).toBeNull();
    expect(screen.getByText('Shipped every single week.')).toBeTruthy();
    expect(container.querySelector('.lp-velocity-badge')).toBeNull();
    expect(container.querySelectorAll('.lp-velocity-item .lp-badge')).toHaveLength(0);
  });

  it('closes on one open statement, two actions and exactly eleven words', () => {
    const { container } = renderHero();
    const close = container.querySelector('.lp-close');

    expect(close.querySelector('.lp-close__card')).toBeNull();
    expect(close.querySelector('p')).toBeNull();

    const actions = within(close).getAllByRole('link');
    expect(actions).toHaveLength(2);
    expect(actions[0].getAttribute('href')).toBe('/create-organization');
    expect(actions[1].getAttribute('href')).toBe('/demo');

    const copy = [
      close.querySelector('h2').textContent,
      ...actions.map((action) => action.textContent),
    ].join(' ');
    expect(copy.match(/[A-Za-z]+/g)).toHaveLength(11);
  });

  it('shows the three pulled app surfaces one at a time in a carousel', () => {
    const { container } = renderHero();
    const section = container.querySelector('.lp-bento-section');

    expect(section.querySelector('.lp-tag')).toBeNull();
    expect(section.querySelector('.lp-carousel')).toBeTruthy();
    expect(section.querySelectorAll('img')).toHaveLength(0);
    expect(within(section).getByRole('heading', { name: 'From draft to camera-ready.' })).toBeTruthy();
    expect(within(section).getByRole('heading', { level: 3, name: 'Write' })).toBeTruthy();

    const shots = section.querySelectorAll('.lp-feature__shot');
    expect(shots).toHaveLength(1);
    const shot = shots[0];
    expect(shot.getAttribute('aria-hidden')).toBe('true');
    expect(shot.hasAttribute('inert')).toBe(true);
    expect(shot.querySelector('.v2-app')).toBeTruthy();
    expect(shot.querySelector('.lp-live-app--fragment')).toBeTruthy();
    expect(shot.querySelector('.v2-side')).toBeNull();
    expect(shot.querySelector('.v2-hdr')).toBeNull();
    expect(shot.querySelector('.lp-app-page')).toBeTruthy();

    fireEvent.click(within(section).getByRole('button', { name: 'Show Review' }));
    expect(within(section).getByRole('heading', { level: 3, name: 'Review' })).toBeTruthy();
    expect(section.querySelectorAll('.lp-feature__shot')).toHaveLength(1);
    expect(section.querySelector('.lp-feature__shot .v2-app')).toBeTruthy();

    expect(section.querySelectorAll('.lp-feature__link')).toHaveLength(0);
    expect(section.textContent).not.toContain('Open the desk');
    expect(section.textContent).not.toMatch(/Command Palette|Insert Equation|Tectonic|runaway macros|cryptograph/i);
  });

  it('walks one problem through the four stages with real desk surfaces', () => {
    const { container } = renderHero();
    const section = container.querySelector('.lp-specimen');

    expect(within(section).getByRole('heading', { name: 'Every stage, in the desk.' })).toBeTruthy();
    expect(section.querySelectorAll('[role="tab"]')).toHaveLength(4);
    expect(section.querySelector('.lp-specimen__cta')).toBeNull();
    expect(section.textContent).not.toContain('Anonymized slip');
    expect(section.textContent).not.toContain('Bank analytics');

    const panel = section.querySelector('.lp-specimen__panel');
    expect(panel.querySelector('.lp-app-compose__split')).toBeTruthy();
    expect(panel.textContent).toContain('AU-0014');

    fireEvent.click(within(section).getByRole('tab', { name: '2. Problem' }));
    const invHeader = panel.querySelector('.v2-invx-header');
    const invRow = panel.querySelector('.v2-invx-row');
    expect(invHeader).toBeTruthy();
    expect(invRow).toBeTruthy();
    // The real Inventory page supplies this template inline; without it every
    // label and value stacks in one column in the specimen.
    expect(invHeader.style.gridTemplateColumns).toContain('minmax(200px, 1fr)');
    expect(invRow.style.gridTemplateColumns).toBe(invHeader.style.gridTemplateColumns);
    expect(panel.textContent).toContain('In review');

    fireEvent.click(within(section).getByRole('tab', { name: '3. Review' }));
    expect(panel.querySelector('.lp-app-reviewdesk__scores')).toBeTruthy();

    fireEvent.click(within(section).getByRole('tab', { name: '4. Exam' }));
    expect(panel.querySelector('.lp-app-examdesk__list')).toBeTruthy();
    expect(panel.querySelector('.lp-app-examdesk__row.is-focus')).toBeTruthy();
  });


});
