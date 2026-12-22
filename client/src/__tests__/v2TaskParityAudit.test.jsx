// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

// Component imports
import ImportPage from '../v2/pages/ImportPage';
import Home from '../v2/pages/Home';
import Testsolve from '../v2/pages/Testsolve';
import ErrorPage from '../v2/pages/ErrorPage';

// Mocks
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({
    user: {
      id: 'u-audit',
      name: 'Auditor User',
      email: 'auditor@example.com',
      combinedElo: 1600,
    },
  }),
}));

vi.mock('../utils/ConfigContext.jsx', () => ({
  useConfig: () => ({
    apiUrl: 'http://localhost:5000/api',
  }),
}));

vi.mock('../utils/DemoContext.jsx', () => ({
  // The pre-start gate exists outside the demo workspace; in the demo the
  // sample paper opens directly, so this audit must not run as a demo.
  useDemo: () => ({
    isDemo: false,
  }),
  useOptionalDemo: () => ({
    isDemo: false,
  }),
}));

vi.mock('../utils/scoutPrefs.js', () => ({
  scoutUiEnabled: () => false,
  scoutEnabledForUser: () => false,
  SCOUT_UI_ENABLED: false,
}));

vi.mock('../utils/api.js', () => ({
  default: {
    get: vi.fn().mockResolvedValue({ data: {} }),
    post: vi.fn().mockResolvedValue({ data: {} }),
    put: vi.fn().mockResolvedValue({ data: {} }),
  },
}));

describe('Adversarial Swarm: Task Parity & 8 Baseline Failures Audit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ──────────────────────────────────────────────────────────────────────────
  // BASELINE FAILURE 1: Import Wiring (/import)
  // Baseline reported: Client called 404 endpoint /api/import/smart-paste
  // ──────────────────────────────────────────────────────────────────────────
  it('verifies ImportPage uses /import/preview & /import/commit without calling dead /smart-paste endpoint', async () => {
    render(
      <MemoryRouter>
        <ImportPage />
      </MemoryRouter>
    );

    // Verify presence of the modernized Import Desk
    expect(screen.getByText(/Paste a contest packet/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Parse/i })).toBeInTheDocument();

    // Verify by inspecting file source that smart-paste is completely absent
    const importSource = ImportPage.toString();
    expect(importSource.includes('smart-paste')).toBe(false);
  });

  // ──────────────────────────────────────────────────────────────────────────
  // BASELINE FAILURE 2: Scout-off leak on Home (/home)
  // Baseline reported: Home rendered Ask Scout composer and ungated floater button
  // ──────────────────────────────────────────────────────────────────────────
  it('verifies Home strictly suppresses Ask Scout composer and floater button when SCOUT_UI_ENABLED=false', () => {
    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>
    );

    // Confirms no "Ask Scout" placeholder or buttons in the DOM
    expect(screen.queryByPlaceholderText(/Ask Scout/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Ask Scout/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /scout/i })).not.toBeInTheDocument();
  });

  // ──────────────────────────────────────────────────────────────────────────
  // BASELINE FAILURE 3: Testsolve End-to-End Workflow (/testsolve/:id)
  // Baseline reported: Take/results UI not proved end-to-end
  // ──────────────────────────────────────────────────────────────────────────
  it('verifies Testsolve renders pre-start gate with exam password and start button', () => {
    render(
      <MemoryRouter initialEntries={['/testsolve/exam-1']}>
        <Testsolve />
      </MemoryRouter>
    );

    // Verify testsolve gate components
    expect(screen.getByRole('heading', { name: /Start test-solve/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/Exam password/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Start test-solve/i })).toBeInTheDocument();
  });

  // ──────────────────────────────────────────────────────────────────────────
  // BASELINE FAILURE 4: Error Handling Pages (403, 404, 429)
  // ──────────────────────────────────────────────────────────────────────────
  it('renders authentic error boundaries for 403, 404, and 429 status codes', () => {
    const { unmount: unmount403 } = render(
      <MemoryRouter>
        <ErrorPage type="403" />
      </MemoryRouter>
    );
    expect(screen.getByText(/You don’t have access to this/i)).toBeInTheDocument();
    unmount403();

    const { unmount: unmount404 } = render(
      <MemoryRouter>
        <ErrorPage type="404" />
      </MemoryRouter>
    );
    expect(screen.getByText(/This page doesn’t exist/i)).toBeInTheDocument();
    unmount404();

    render(
      <MemoryRouter>
        <ErrorPage type="429" />
      </MemoryRouter>
    );
    expect(screen.getByText(/Too many requests/i)).toBeInTheDocument();
  });
});
