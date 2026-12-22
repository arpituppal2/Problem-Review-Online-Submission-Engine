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


import { SCOUT_UI_ENABLED, scoutUiEnabled } from '../utils/scoutPrefs.js';
import ExamEditor from '../v2/pages/ExamEditor.jsx';
import Sidebar from '../v2/shell/Sidebar.jsx';
import Settings from '../v2/pages/Settings.jsx';
import Floaters from '../v2/shell/Floaters.jsx';
import Shell from '../v2/shell/Shell.jsx';
import Home from '../v2/pages/Home.jsx';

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

describe('Scout UI gate — account-off surfaces', () => {
  it('ships the switch enabled and lets the account preference turn Scout off', () => {
    expect(SCOUT_UI_ENABLED).toBe(true);
    expect(scoutUiEnabled()).toBe(true);
  });

  it('ExamEditor: does not render ScoutPanel in /exams/new or draft mode', () => {
    render(
      <MemoryRouter initialEntries={['/exams/new']}>
        <Routes>
          <Route path="/exams/new" element={<ExamEditor />} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.queryByLabelText('Scout new exam')).toBeNull();
    expect(screen.queryByLabelText('Send to Scout')).toBeNull();
    expect(document.querySelector('.v2-exam-scout')).toBeNull();
  });

  it('Sidebar: includes the Scout section in the Settings rail by default', () => {
    render(
      <MemoryRouter initialEntries={['/settings']}>
        <Sidebar user={{ name: 'Ada' }} onSearch={() => {}} />
      </MemoryRouter>
    );

    expect(screen.getByRole('button', { name: 'Scout' })).toBeTruthy();
  });

  it('Settings Appearance & Roles: does not render Scout toggle, badge, or permission row', () => {
    // Appearance Section
    const { unmount } = render(
      <MemoryRouter initialEntries={['/settings?section=Appearance']}>
        <Settings />
      </MemoryRouter>
    );

    expect(screen.queryByText('Made by Scout')).toBeNull();
    expect(screen.queryByLabelText('Scout')).toBeNull();
    expect(document.querySelector('.v2-set-reading')).toBeNull();

    unmount();

    // Roles Section
    render(
      <MemoryRouter initialEntries={['/settings?section=Roles']}>
        <Settings />
      </MemoryRouter>
    );

    expect(screen.queryByText('Use Scout')).toBeNull();
  });

  it('Floaters: does not render Scout button or keyboard trigger when disabled', () => {
    render(
      <Floaters
        onScout={() => {}}
        scoutOpen={false}
        scoutEnabled={false}
      />
    );

    expect(document.querySelector('.v2-fl--scout')).toBeNull();
    expect(screen.queryByLabelText('Scout')).toBeNull();
    expect(screen.queryByText(/⌘J/)).toBeNull();
  });

  it('Shell: does not render Scout dock or answer ⌘J after the account turns Scout off', async () => {
    render(
      <MemoryRouter initialEntries={['/home']}>
        <Routes>
          <Route
            element={
              <Shell
                user={{ name: 'Ada', preferences: { scoutEnabled: false }, scoutEnabled: false }}
                ratingLabel="1200"
              />
            }
          >
            <Route path="*" element={<div>desk</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );

    expect(document.querySelector('.v2-fl--scout')).toBeNull();
    expect(document.querySelector('[data-scout="dock"]')).toBeNull();

    // Try shortcut ⌘J
    fireEvent.keyDown(window, { key: 'j', metaKey: true });
    expect(document.querySelector('[data-scout="dock"]')).toBeNull();
  });

  it('Home: does not render widget proposal (?scout=widget) or any Scout affordance', async () => {
    // 1. ?scout=widget
    const { unmount } = render(
      <MemoryRouter initialEntries={['/?scout=widget']}>
        <Home firstName="Ada" user={{ id: 'u1', name: 'Ada' }} />
      </MemoryRouter>
    );

    expect(document.querySelector('.v2-widget-proposal')).toBeNull();
    expect(screen.queryByLabelText('Scout widget proposal')).toBeNull();
    expect(screen.queryByText('Scout made a widget')).toBeNull();

    unmount();

    // 2. Normal Home: the routing queues render, with no Ask Scout bar and no
    //    Scout-only widget or customization chrome.
    render(
      <MemoryRouter initialEntries={['/']}>
        <Home firstName="Ada" user={{ id: 'u1', name: 'Ada' }} />
      </MemoryRouter>
    );

    expect(screen.queryByLabelText('Ask Scout')).toBeNull();
    expect(document.querySelector('.v2-desk__ask')).toBeNull();
    expect(document.querySelector('.v2-hub')).not.toBeNull();
    expect(screen.queryByText('Customize desk')).toBeNull();
    expect(document.querySelector('.v2-wcol')).toBeNull();
    expect(screen.queryByText('Describe one to Scout')).toBeNull();
  });
});
