// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { forwardRef } from 'react';

expect.extend(jestDomMatchers);
afterEach(cleanup);

const { get, patch, post } = vi.hoisted(() => ({
  get: vi.fn(() => Promise.resolve({ data: [] })),
  patch: vi.fn(() => Promise.resolve({ data: {} })),
  post: vi.fn(() => Promise.resolve({ data: {} })),
}));

vi.mock('../utils/api.js', () => ({
  default: { get, patch, post },
  getApiErrorMessage: (err, fallback) => fallback,
}));
vi.mock('../components/latex/LatexEditor.jsx', () => ({
  default: forwardRef(({ value, label }, ref) => <textarea ref={ref} aria-label={label} value={value} readOnly />),
}));
vi.mock('../components/KatexRenderer.jsx', () => ({
  default: ({ latex }) => <span>{latex}</span>,
}));
vi.mock('../v2/shell/AccountMenu.jsx', () => ({
  default: () => <div data-testid="account" />,
}));
vi.mock('../utils/DemoContext.jsx', () => ({
  useDemo: () => ({ isDemo: false }),
  useOptionalDemo: () => ({ isDemo: false }),
}));
vi.mock("../components/GlobalChatDrawer.jsx", () => ({ default: () => null }));

vi.mock('../utils/AuthContext.jsx', () => {
  const auth = () => ({
    user: { id: 'u1', name: 'Ada', preferences: { scoutEnabled: false }, scoutEnabled: false },
    applyUserPatch: vi.fn(),
    logout: vi.fn(),
  });
  return { useAuth: () => auth(), useOptionalAuth: () => auth() };
});

import ExamEditor from '../v2/pages/ExamEditor.jsx';
import Settings from '../v2/pages/Settings.jsx';
import Shell from '../v2/shell/Shell.jsx';
import Home from '../v2/pages/Home.jsx';
import Fix from '../v2/pages/Fix.jsx';

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue({ data: [] });
  patch.mockResolvedValue({ data: {} });
  post.mockResolvedValue({ data: {} });
  window.localStorage?.clear();
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
});

describe('Adversarial Scout Hard-Off Empirical Harness', () => {
  describe('Group 1: URL Parameters Probe', () => {
    it('Probe 1.1: /?scout=1 mounted in Shell must not mount Scout Dock or floater', () => {
      render(
        <MemoryRouter initialEntries={['/?scout=1']}>
          <Routes>
            <Route
              element={
                <Shell
                  user={{ name: 'Ada', preferences: { scoutEnabled: false }, scoutEnabled: false }}
                  ratingLabel="1200"
                />
              }
            >
              <Route path="*" element={<div data-testid="desk">desk</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      );
      expect(document.querySelector('[data-scout="dock"]')).toBeNull();
      expect(document.querySelector('.v2-scout')).toBeNull();
      expect(screen.queryByLabelText('Scout')).toBeNull();
      expect(document.querySelector('.v2-fl--scout')).toBeNull();
    });

    it('Probe 1.2: /?scout=widget mounted in Home must not render Scout widget proposal', () => {
      render(
        <MemoryRouter initialEntries={['/?scout=widget']}>
          <Home firstName="Ada" user={{ id: 'u1', name: 'Ada' }} />
        </MemoryRouter>
      );
      expect(document.querySelector('.v2-widget-proposal')).toBeNull();
      expect(screen.queryByLabelText('Scout widget proposal')).toBeNull();
      expect(screen.queryByText(/Scout made a widget/i)).toBeNull();
    });

    it('Probe 1.3: /?scout=true mounted in Shell must not mount Scout Dock', () => {
      render(
        <MemoryRouter initialEntries={['/?scout=true']}>
          <Routes>
            <Route
              element={
                <Shell
                  user={{ name: 'Ada', preferences: { scoutEnabled: false }, scoutEnabled: false }}
                  ratingLabel="1200"
                />
              }
            >
              <Route path="*" element={<div data-testid="desk">desk</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      );
      expect(document.querySelector('[data-scout="dock"]')).toBeNull();
      expect(document.querySelector('.v2-scout')).toBeNull();
      expect(screen.queryByLabelText('Scout')).toBeNull();
    });

    it('Probe 1.4: /fix?fix-thread=1 and /fix?scout=fix-thread must not render Scout suggestions or buttons', () => {
      const { unmount } = render(
        <MemoryRouter initialEntries={['/fix?fix-thread=1']}>
          <Routes>
            <Route path="/fix" element={<Fix />} />
          </Routes>
        </MemoryRouter>
      );
      expect(screen.queryByText(/With Scout’s suggestion/i)).toBeNull();
      expect(screen.queryByRole('button', { name: /Ask Scout/i })).toBeNull();
      unmount();

      render(
        <MemoryRouter initialEntries={['/fix?scout=fix-thread']}>
          <Routes>
            <Route path="/fix" element={<Fix />} />
          </Routes>
        </MemoryRouter>
      );
      expect(screen.queryByText(/With Scout’s suggestion/i)).toBeNull();
      expect(screen.queryByRole('button', { name: /Ask Scout/i })).toBeNull();
    });
  });

  describe('Group 2: Route Transitions Probe', () => {
    it('Probe 2.1: /exams/new and /exams/review in ExamEditor must not render ScoutPanel or Send to Scout', () => {
      const { unmount } = render(
        <MemoryRouter initialEntries={['/exams/new']}>
          <Routes>
            <Route path="/exams/new" element={<ExamEditor />} />
          </Routes>
        </MemoryRouter>
      );
      expect(screen.queryByLabelText('Scout new exam')).toBeNull();
      expect(screen.queryByLabelText('Send to Scout')).toBeNull();
      expect(document.querySelector('.v2-exam-scout')).toBeNull();
      unmount();

      render(
        <MemoryRouter initialEntries={['/exams/review']}>
          <Routes>
            <Route path="/exams/review" element={<ExamEditor />} />
          </Routes>
        </MemoryRouter>
      );
      expect(screen.queryByLabelText('Scout exam draft')).toBeNull();
      expect(screen.queryByLabelText('Send to Scout draft')).toBeNull();
      expect(document.querySelector('.v2-exam-scout')).toBeNull();
    });

    it('Probe 2.2: /settings?section=Scout stays reachable when the account turned Scout off, with no workspace or platform gate', () => {
      render(
        <MemoryRouter initialEntries={['/settings?section=Scout']}>
          <Settings />
        </MemoryRouter>
      );
      const scoutToggles = screen.queryAllByLabelText('Scout');
      expect(scoutToggles).toHaveLength(1);
      expect(scoutToggles[0].getAttribute('aria-pressed')).toBe('false');
      expect(scoutToggles[0].disabled).toBe(false);
      expect(screen.queryByText(/platform owner/i)).toBeNull();
      expect(screen.queryByText(/off for this workspace/i)).toBeNull();
      expect(screen.queryByText('Made by Scout')).toBeNull();
    });
  });

  describe('Group 3: Keyboard Events Probe', () => {
    it('Probe 3.1: ⌘J keydown event must not open Scout dock in Shell', () => {
      render(
        <MemoryRouter initialEntries={['/home']}>
          <Routes>
            <Route element={<Shell user={{ name: 'Ada' }} ratingLabel="1200" />}>
              <Route path="*" element={<div>desk</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      );
      expect(document.querySelector('[data-scout="dock"]')).toBeNull();
      fireEvent.keyDown(window, { key: 'j', metaKey: true });
      expect(document.querySelector('[data-scout="dock"]')).toBeNull();
    });

    it('Probe 3.2: Ctrl+J keydown event must not open Scout dock in Shell', () => {
      render(
        <MemoryRouter initialEntries={['/home']}>
          <Routes>
            <Route element={<Shell user={{ name: 'Ada' }} ratingLabel="1200" />}>
              <Route path="*" element={<div>desk</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      );
      expect(document.querySelector('[data-scout="dock"]')).toBeNull();
      fireEvent.keyDown(window, { key: 'j', ctrlKey: true });
      expect(document.querySelector('[data-scout="dock"]')).toBeNull();
    });
  });

  describe('Group 4: Window Events Probe', () => {
    it('Probe 4.1: CustomEvent prose:open-scout must not open Scout dock', () => {
      render(
        <MemoryRouter initialEntries={['/home']}>
          <Routes>
            <Route element={<Shell user={{ name: 'Ada' }} ratingLabel="1200" />}>
              <Route path="*" element={<div>desk</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      );
      window.dispatchEvent(new CustomEvent('prose:open-scout', { detail: { preset: '1' } }));
      expect(document.querySelector('[data-scout="dock"]')).toBeNull();
    });

    it('Probe 4.2: CustomEvent prose:toggle-scout must not open Scout dock', () => {
      render(
        <MemoryRouter initialEntries={['/home']}>
          <Routes>
            <Route element={<Shell user={{ name: 'Ada' }} ratingLabel="1200" />}>
              <Route path="*" element={<div>desk</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      );
      window.dispatchEvent(new CustomEvent('prose:toggle-scout'));
      expect(document.querySelector('[data-scout="dock"]')).toBeNull();
    });

    it('Probe 4.3: CustomEvent prose:open-scout must not open Scout dock', () => {
      render(
        <MemoryRouter initialEntries={['/home']}>
          <Routes>
            <Route element={<Shell user={{ name: 'Ada' }} ratingLabel="1200" />}>
              <Route path="*" element={<div>desk</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      );
      window.dispatchEvent(new CustomEvent('prose:open-scout', { detail: { preset: '1' } }));
      expect(document.querySelector('[data-scout="dock"]')).toBeNull();
    });

    it('Probe 4.4: CustomEvent prose:toggle-scout must not open Scout dock', () => {
      render(
        <MemoryRouter initialEntries={['/home']}>
          <Routes>
            <Route element={<Shell user={{ name: 'Ada' }} ratingLabel="1200" />}>
              <Route path="*" element={<div>desk</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      );
      window.dispatchEvent(new CustomEvent('prose:toggle-scout'));
      expect(document.querySelector('[data-scout="dock"]')).toBeNull();
    });
  });
});
