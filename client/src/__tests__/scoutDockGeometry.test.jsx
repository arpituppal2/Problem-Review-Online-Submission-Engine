// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

expect.extend(jestDomMatchers);
afterEach(cleanup);

const api = vi.hoisted(() => ({
  get: vi.fn(() => Promise.resolve({ data: { threads: [] } })),
  post: vi.fn(() => Promise.resolve({ data: {} })),
  patch: vi.fn(() => Promise.resolve({ data: {} })),
  delete: vi.fn(() => Promise.resolve({ data: {} })),
}));
vi.mock('../utils/api.js', () => ({ default: api }));

import Dock from '../v2/scout/Dock.jsx';
import {
  SCOUT_DOCK_GEOMETRY_KEY,
  SCOUT_DOCK_MIN_HEIGHT,
  clampDockGeometry,
  moveDockGeometry,
  readDockGeometry,
  resizeDockGeometry,
  writeDockGeometry,
} from '../v2/scout/dockGeometry.js';

const scoutCss = readFileSync('src/v2/styles/scout.css', 'utf8');
const VIEWPORT = { width: 1200, height: 800 };
const PANEL_AREA = { left: 240, top: 10, width: 950, height: 742 };

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: query === '(min-width: 601px)',
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
});

describe('Scout dock geometry helpers', () => {
  it('clamps position and size inside the viewport', () => {
    expect(SCOUT_DOCK_MIN_HEIGHT).toBe(420);
    expect(clampDockGeometry({ left: -100, top: 900, width: 5000, height: 10 }, VIEWPORT)).toEqual({
      left: 8,
      top: 372,
      width: 1184,
      height: 420,
    });
    expect(moveDockGeometry({ left: 100, top: 100, width: 400, height: 400 }, 5000, -5000, VIEWPORT)).toEqual({
      left: 792,
      top: 8,
      width: 400,
      height: 420,
    });
  });

  it('clamps move and resize inside the app panel safe area', () => {
    expect(clampDockGeometry({ left: -100, top: 2000, width: 5000, height: 5000 }, PANEL_AREA)).toEqual({
      left: 248,
      top: 18,
      width: 934,
      height: 726,
    });
    expect(moveDockGeometry({ left: 300, top: 100, width: 400, height: 420 }, 5000, 5000, PANEL_AREA)).toEqual({
      left: 782,
      top: 324,
      width: 400,
      height: 420,
    });
    expect(resizeDockGeometry({ left: 300, top: 100, width: 400, height: 420 }, -500, 500, 'w', PANEL_AREA)).toEqual({
      left: 248,
      top: 100,
      width: 452,
      height: 420,
    });
  });

  it('resizes from edges and corners while keeping the minimum size', () => {
    const start = { left: 100, top: 100, width: 400, height: 400 };
    expect(resizeDockGeometry(start, 50, 30, 'se', VIEWPORT)).toEqual({
      left: 100,
      top: 100,
      width: 450,
      height: 430,
    });
    expect(resizeDockGeometry(start, -500, -500, 'nw', VIEWPORT)).toEqual({
      left: 8,
      top: 8,
      width: 492,
      height: 492,
    });
    expect(resizeDockGeometry(start, 5000, 5000, 'se', VIEWPORT)).toEqual({
      left: 100,
      top: 100,
      width: 1092,
      height: 692,
    });
    expect(resizeDockGeometry(start, -500, -500, 'se', VIEWPORT)).toEqual({
      left: 100,
      top: 100,
      width: 320,
      height: 420,
    });
  });

  it('persists and reloads geometry from localStorage', () => {
    writeDockGeometry({ left: 120, top: 140, width: 480, height: 520 });
    expect(JSON.parse(window.localStorage.getItem(SCOUT_DOCK_GEOMETRY_KEY))).toEqual({
      left: 120,
      top: 140,
      width: 480,
      height: 520,
    });
    expect(readDockGeometry()).toEqual({ left: 120, top: 140, width: 480, height: 520 });
  });
});

describe('Scout dock drag and resize', () => {
  function renderDock() {
    return render(
      <MemoryRouter initialEntries={['/write']}>
        <Routes>
          <Route path="*" element={<Dock open onClose={vi.fn()} />} />
        </Routes>
      </MemoryRouter>
    );
  }

  it('moves from the header and resizes from the corner, saving geometry', async () => {
    const { container } = renderDock();
    await screen.findByRole('textbox', { name: 'Ask Scout' });
    const dock = container.querySelector('.v2-scout');
    expect(dock).not.toBeNull();
    dock.getBoundingClientRect = () => ({
      left: 700, top: 300, width: 416, height: 420, right: 1116, bottom: 720,
    });

    const header = container.querySelector('.scout-dock-header');
    fireEvent.pointerDown(header, { button: 0, clientX: 750, clientY: 320, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 650, clientY: 260, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 650, clientY: 260, pointerId: 1 });
    await waitFor(() => expect(dock.style.left).toBe('600px'));
    expect(dock.style.top).toBe('240px');
    expect(dock.style.width).toBe('416px');
    expect(dock.style.height).toBe('420px');
    expect(dock.getAttribute('data-dock-floating')).toBe('1');

    const handle = container.querySelector('.scout-dock-resize--se');
    expect(handle).not.toBeNull();
    fireEvent.pointerDown(handle, { button: 0, clientX: 1016, clientY: 660, pointerId: 2 });
    fireEvent.pointerMove(window, { clientX: 1116, clientY: 760, pointerId: 2 });
    fireEvent.pointerUp(window, { clientX: 1116, clientY: 760, pointerId: 2 });
    await waitFor(() => expect(dock.style.width).toBe('516px'));
    expect(dock.style.height).toBe('520px');
    expect(JSON.parse(window.localStorage.getItem(SCOUT_DOCK_GEOMETRY_KEY))).toEqual({
      left: 600,
      top: 240,
      width: 516,
      height: 520,
    });
  });

  it('clamps saved geometry on window resize and ignores geometry on phones', async () => {
    window.localStorage.setItem(SCOUT_DOCK_GEOMETRY_KEY, JSON.stringify({
      left: 900, top: 500, width: 500, height: 500,
    }));
    const { container, unmount } = renderDock();
    await screen.findByRole('textbox', { name: 'Ask Scout' });
    const dock = container.querySelector('.v2-scout');
    expect(dock.style.left).toBe('692px');
    expect(dock.style.top).toBe('292px');
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 });
    fireEvent(window, new Event('resize'));
    await waitFor(() => expect(dock.style.left).toBe('292px'));
    expect(dock.style.top).toBe('92px');
    expect(JSON.parse(window.localStorage.getItem(SCOUT_DOCK_GEOMETRY_KEY))).toEqual({
      left: 292, top: 92, width: 500, height: 500,
    });
    unmount();

    window.matchMedia = vi.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }));
    const phone = renderDock();
    await screen.findByRole('textbox', { name: 'Ask Scout' });
    const phoneDock = phone.container.querySelector('.v2-scout');
    expect(phoneDock.getAttribute('data-dock-floating')).toBeNull();
    expect(phone.container.querySelector('.scout-dock-resize')).toBeNull();
  });

  it('moves from the visible header grip even when the pointer target is its icon', async () => {
    const { container } = renderDock();
    await screen.findByRole('textbox', { name: 'Ask Scout' });
    const dock = container.querySelector('.v2-scout');
    dock.getBoundingClientRect = () => ({
      left: 700, top: 300, width: 416, height: 420, right: 1116, bottom: 720,
    });
    const grip = container.querySelector('.scout-dock-grip');
    expect(grip).not.toBeNull();
    const icon = grip.querySelector('svg');
    expect(icon).not.toBeNull();
    fireEvent.pointerDown(icon, { button: 0, clientX: 715, clientY: 320, pointerId: 3 });
    fireEvent.pointerMove(window, { clientX: 615, clientY: 260, pointerId: 3 });
    fireEvent.pointerUp(window, { clientX: 615, clientY: 260, pointerId: 3 });
    await waitFor(() => expect(dock.style.left).toBe('600px'));
    expect(dock.style.top).toBe('240px');
  });

  it('keeps the dock inside the app panel when dragged and resized', async () => {
    window.localStorage.setItem(SCOUT_DOCK_GEOMETRY_KEY, JSON.stringify({
      left: 300, top: 100, width: 400, height: 420,
    }));
    const { container } = render(
      <MemoryRouter initialEntries={['/write']}>
        <main className="v2-panel">
          <Routes>
            <Route path="*" element={<Dock open onClose={vi.fn()} />} />
          </Routes>
        </main>
      </MemoryRouter>
    );
    await screen.findByRole('textbox', { name: 'Ask Scout' });
    const panel = container.querySelector('.v2-panel');
    panel.getBoundingClientRect = () => ({
      left: 240, top: 10, width: 950, height: 742, right: 1190, bottom: 752,
    });
    const dock = container.querySelector('.v2-scout');
    const header = container.querySelector('.scout-dock-header');
    fireEvent.pointerDown(header, { button: 0, clientX: 350, clientY: 120, pointerId: 4 });
    fireEvent.pointerMove(window, { clientX: 5000, clientY: 5000, pointerId: 4 });
    fireEvent.pointerUp(window, { clientX: 5000, clientY: 5000, pointerId: 4 });
    await waitFor(() => expect(dock.style.left).toBe('782px'));
    expect(dock.style.top).toBe('324px');
    expect(dock.style.height).toBe('420px');

    const handle = container.querySelector('.scout-dock-resize--se');
    fireEvent.pointerDown(handle, { button: 0, clientX: 1182, clientY: 744, pointerId: 5 });
    fireEvent.pointerMove(window, { clientX: 5000, clientY: 5000, pointerId: 5 });
    fireEvent.pointerUp(window, { clientX: 5000, clientY: 5000, pointerId: 5 });
    await waitFor(() => expect(dock.style.width).toBe('400px'));
    expect(dock.style.height).toBe('420px');
    expect(JSON.parse(window.localStorage.getItem(SCOUT_DOCK_GEOMETRY_KEY))).toEqual({
      left: 782, top: 324, width: 400, height: 420,
    });
  });

  it('keeps the composer visible at the minimum height and keeps the header grip out of the title', () => {
    expect(scoutCss).toMatch(/\.scout-start--dock\s*\{[^}]*min-height:\s*0;/s);
    expect(scoutCss).toMatch(/\.scout-dock-hero-area\s*\{[^}]*flex:\s*1 1 auto;[^}]*min-height:\s*0;/s);
    expect(scoutCss).toMatch(/\.scout-start--dock \.scout-dock-recent\s*\{[^}]*flex:\s*0 10 auto;[^}]*min-height:\s*0;/s);
    expect(scoutCss).toMatch(/\.scout-start--dock > \.scout-bottom\s*\{[^}]*flex:\s*none;/s);
    expect(scoutCss).toMatch(/\.scout-dock-header \.scout-header-controls\s*\{[^}]*flex:\s*1 1 0;[^}]*width:\s*auto;[^}]*min-width:\s*0;/s);
  });

  it('does not start a drag from header buttons', async () => {
    const { container } = renderDock();
    await screen.findByRole('textbox', { name: 'Ask Scout' });
    const dock = container.querySelector('.v2-scout');
    dock.getBoundingClientRect = () => ({
      left: 700, top: 300, width: 416, height: 420, right: 1116, bottom: 720,
    });
    const button = container.querySelector('.scout-dock-header button');
    fireEvent.pointerDown(button, { button: 0, clientX: 750, clientY: 320, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 650, clientY: 260, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 650, clientY: 260, pointerId: 1 });
    expect(dock.getAttribute('data-dock-floating')).toBeNull();
    expect(window.localStorage.getItem(SCOUT_DOCK_GEOMETRY_KEY)).toBeNull();
  });
});
