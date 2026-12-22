// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ImportPage from '../v2/pages/ImportPage.jsx';
import api from '../utils/api.js';

expect.extend(jestDomMatchers);
afterEach(cleanup);

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock('../utils/api.js', () => ({
  default: {
    post: vi.fn(),
  },
  getApiErrorMessage: (err, fallback = 'Something went wrong.') => {
    const data = err?.response?.data;
    if (data && typeof data === 'object' && data.error) {
      if (typeof data.error === 'string') return data.error;
      if (typeof data.error.message === 'string') return data.error.message;
      if (typeof data.error.code === 'string') return data.error.code;
    }
    if (data && typeof data === 'object' && typeof data.message === 'string') return data.message;
    return fallback;
  },
}));

describe('V2 ImportPage Adversarial & Edge Case Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Empty and Whitespace Handling', () => {
    it('does not invoke API when clicking Parse with empty or whitespace-only text', () => {
      render(
        <MemoryRouter>
          <ImportPage />
        </MemoryRouter>
      );

      const textarea = screen.getByRole('textbox', { name: /import/i });
      const parseBtn = screen.getByRole('button', { name: /Parse/i });

      // Completely empty
      fireEvent.click(parseBtn);
      expect(api.post).not.toHaveBeenCalled();

      // Whitespace only (spaces, newlines, tabs)
      fireEvent.change(textarea, { target: { value: '   \n\t  \r\n   ' } });
      fireEvent.click(parseBtn);
      expect(api.post).not.toHaveBeenCalled();
    });
  });

  describe('Formula Injection & Row Filtering at Commit', () => {
    it('CRITICAL ADVERSARIAL CHECK: verifies what payload is sent to /import/commit when invalid rows exist', async () => {
      // Simulate backend preview returning 1 valid problem and 1 formula injection problem
      const validRow = {
        index: 2,
        valid: true,
        errors: [],
        payload: {
          latex: 'Find all solutions to $x^2 + 1 = 0$',
          topics: ['Algebra'],
          difficulty: '5',
        },
      };

      const formulaInjectionRow = {
        index: 3,
        valid: false,
        errors: ['"content" starts with a formula character (= + - @) and was rejected.'],
        payload: {
          latex: "=cmd|' /C calc'!A0",
          topics: ['Algebra'],
          difficulty: '5',
        },
      };

      api.post.mockResolvedValueOnce({
        data: {
          validCount: 1,
          errorCount: 1,
          rows: [validRow, formulaInjectionRow],
        },
      });

      render(
        <MemoryRouter>
          <ImportPage />
        </MemoryRouter>
      );

      const textarea = screen.getByRole('textbox', { name: /import/i });
      fireEvent.change(textarea, { target: { value: 'content,topics\n...' } });
      fireEvent.click(screen.getByRole('button', { name: /Parse/i }));

      // Wait for preview to render
      expect(await screen.findByText(/2 problems found \(1 valid\)/i)).toBeInTheDocument();
      expect(screen.getByText("=cmd|' /C calc'!A0")).toBeInTheDocument();
      expect(screen.getByText(/"content" starts with a formula character/i)).toBeInTheDocument();

      // Mock commit response
      api.post.mockResolvedValueOnce({
        data: {
          created: 1,
          skipped: 1,
        },
      });

      // User clicks Import (1)
      const commitBtn = screen.getByRole('button', { name: /Import \(1\)/i });
      fireEvent.click(commitBtn);

      await waitFor(() => {
        expect(api.post).toHaveBeenCalledWith('/import/commit', expect.any(Object));
      });

      // INSPECT THE CALL PAYLOAD TO /import/commit
      const commitCall = api.post.mock.calls.find((call) => call[0] === '/import/commit');
      const submittedRows = commitCall[1].rows;
      const containsFormulaInjection = submittedRows.some((r) =>
        r.payload?.latex?.startsWith('=') || r.valid === false
      );

      // VERIFICATION:
      // ImportPage must send only valid rows ({ rows: validRows })
      // and exclude invalid / formula-injection rows:
      expect(submittedRows.length).toBe(1);
      expect(containsFormulaInjection).toBe(false);
      expect(submittedRows[0].payload.latex).toBe('Find all solutions to $x^2 + 1 = 0$');
    });

    it('invalidates preview result when user edits textarea after parsing', async () => {
      api.post.mockResolvedValueOnce({
        data: {
          validCount: 1,
          errorCount: 0,
          rows: [
            {
              index: 2,
              valid: true,
              errors: [],
              payload: { latex: 'Old Problem', topics: ['Math'] },
            },
          ],
        },
      });

      render(
        <MemoryRouter>
          <ImportPage />
        </MemoryRouter>
      );

      const textarea = screen.getByRole('textbox', { name: /import/i });
      fireEvent.change(textarea, { target: { value: 'initial csv' } });
      fireEvent.click(screen.getByRole('button', { name: /Parse/i }));

      expect(await screen.findByRole('button', { name: /Import \(1\)/i })).toBeInTheDocument();
      expect(screen.getByText('Old Problem')).toBeInTheDocument();

      // Edit textarea
      fireEvent.change(textarea, { target: { value: 'initial csv edited' } });

      // Preview result and import button should be cleared
      expect(screen.queryByRole('button', { name: /Import/i })).not.toBeInTheDocument();
      expect(screen.queryByText('Old Problem')).not.toBeInTheDocument();
    });
  });

  describe('HTTP Error Status Resilience (400, 401, 403, 429, 500, Network Disconnect)', () => {
    it.each([
      [400, { error: { message: 'Invalid CSV format: unmatched quote at line 4' } }, 'Invalid CSV format: unmatched quote at line 4'],
      [401, { error: { code: 'AUTHENTICATION_REQUIRED' } }, 'AUTHENTICATION_REQUIRED'],
      [403, { error: { message: 'Admin access required to import problems.' } }, 'Admin access required to import problems.'],
      [429, { error: { message: 'Rate limit exceeded. Please wait 1 minute.' } }, 'Rate limit exceeded. Please wait 1 minute.'],
      [500, { error: { message: 'Internal server error while compiling report' } }, 'Internal server error while compiling report'],
      [502, null, 'Could not parse this text.'], // proxy failure / bad gateway with no JSON
    ])('handles preview error status %i gracefully without crashing', async (status, responseData, expectedMessage) => {
      api.post.mockRejectedValueOnce({
        response: responseData ? { status, data: responseData } : { status },
      });

      render(
        <MemoryRouter>
          <ImportPage />
        </MemoryRouter>
      );

      const textarea = screen.getByRole('textbox', { name: /import/i });
      fireEvent.change(textarea, { target: { value: 'some,data\n1,2' } });
      const parseBtn = screen.getByRole('button', { name: /Parse/i });
      fireEvent.click(parseBtn);

      expect(await screen.findByText(new RegExp(expectedMessage, 'i'))).toBeInTheDocument();
      expect(parseBtn).not.toBeDisabled();
      expect(screen.getByRole('button', { name: /Parse/i })).toHaveTextContent('Parse');
    });

    it('handles total network disconnect during preview without crashing', async () => {
      // Axios network error has no response property
      api.post.mockRejectedValueOnce(new Error('Network Error'));

      render(
        <MemoryRouter>
          <ImportPage />
        </MemoryRouter>
      );

      const textarea = screen.getByRole('textbox', { name: /import/i });
      fireEvent.change(textarea, { target: { value: 'some,data\n1,2' } });
      fireEvent.click(screen.getByRole('button', { name: /Parse/i }));

      expect(await screen.findByText('Could not parse this text.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Parse/i })).not.toBeDisabled();
    });

    it('handles network disconnect during commit without white-screening', async () => {
      // First preview succeeds
      api.post.mockResolvedValueOnce({
        data: {
          validCount: 1,
          errorCount: 0,
          rows: [{ index: 2, valid: true, errors: [], payload: { latex: 'Problem 1', topics: ['Math'] } }],
        },
      });

      render(
        <MemoryRouter>
          <ImportPage />
        </MemoryRouter>
      );

      fireEvent.change(screen.getByRole('textbox', { name: /import/i }), { target: { value: 'test,data' } });
      fireEvent.click(screen.getByRole('button', { name: /Parse/i }));

      const commitBtn = await screen.findByRole('button', { name: /Import \(1\)/i });

      // Then commit fails with network disconnect
      api.post.mockRejectedValueOnce(new Error('Network disconnected'));
      fireEvent.click(commitBtn);

      expect(await screen.findByText('Could not import these problems.')).toBeInTheDocument();
      // Button is re-enabled and preview remains visible
      expect(screen.getByRole('button', { name: /Import \(1\)/i })).not.toBeDisabled();
      expect(screen.getByText('Problem 1')).toBeInTheDocument();
    });
  });

  describe('Rapid Multi-click & Concurrency Resilience', () => {
    it('guards against rapid multiple clicks on Parse button', async () => {
      let resolvePromise;
      api.post.mockImplementationOnce(() => new Promise((resolve) => {
        resolvePromise = resolve;
      }));

      render(
        <MemoryRouter>
          <ImportPage />
        </MemoryRouter>
      );

      const textarea = screen.getByRole('textbox', { name: /import/i });
      fireEvent.change(textarea, { target: { value: 'content,topics\nFind $x$,Math' } });
      const parseBtn = screen.getByRole('button', { name: /Parse/i });

      // Rapidly click Parse multiple times
      fireEvent.click(parseBtn);
      fireEvent.click(parseBtn);
      fireEvent.click(parseBtn);

      // Only the first call should trigger api.post because busy is set synchronously in state
      // (or button becomes disabled)
      expect(api.post).toHaveBeenCalledTimes(1);

      // Resolve the request
      resolvePromise({ data: { rows: [] } });
      await waitFor(() => {
        expect(parseBtn).toHaveTextContent('Parse');
      });
    });

    it('guards against rapid multiple clicks on Commit button', async () => {
      api.post.mockResolvedValueOnce({
        data: {
          validCount: 1,
          errorCount: 0,
          rows: [{ index: 2, valid: true, errors: [], payload: { latex: 'Problem 1', topics: ['Math'] } }],
        },
      });

      render(
        <MemoryRouter>
          <ImportPage />
        </MemoryRouter>
      );

      fireEvent.change(screen.getByRole('textbox', { name: /import/i }), { target: { value: 'test,data' } });
      fireEvent.click(screen.getByRole('button', { name: /Parse/i }));

      const commitBtn = await screen.findByRole('button', { name: /Import \(1\)/i });

      let resolveCommit;
      api.post.mockImplementationOnce(() => new Promise((resolve) => {
        resolveCommit = resolve;
      }));

      // Rapidly click commit twice
      fireEvent.click(commitBtn);
      fireEvent.click(commitBtn);

      // Check number of commit calls
      const commitCalls = api.post.mock.calls.filter((c) => c[0] === '/import/commit');
      expect(commitCalls.length).toBe(1);

      resolveCommit({ data: { created: 1, skipped: 0 } });
      await waitFor(() => {
        expect(screen.getByText(/Imported 1 problem/i)).toBeInTheDocument();
      });
    });
  });

  describe('Complex LaTeX, Unicode, and Math Delimiters', () => {
    it('renders complex math delimiters and unicode characters in row preview without crashing', async () => {
      const complexLatex = 'Let $\\alpha, \\beta \\in \\mathbb{C}$ satisfy $\\sum_{i=1}^n i = \\frac{n(n+1)}{2}$ and $\\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}$. Prove that $\\forall x \\ge 0, f(x) \\neq 0$.';

      api.post.mockResolvedValueOnce({
        data: {
          validCount: 1,
          errorCount: 0,
          rows: [
            {
              index: 2,
              valid: true,
              errors: [],
              payload: {
                latex: complexLatex,
                topics: ['Complex Analysis', 'Calculus', '高等数学'],
                difficulty: '9',
              },
            },
          ],
        },
      });

      render(
        <MemoryRouter>
          <ImportPage />
        </MemoryRouter>
      );

      fireEvent.change(screen.getByRole('textbox', { name: /import/i }), { target: { value: 'math,data' } });
      fireEvent.click(screen.getByRole('button', { name: /Parse/i }));

      expect(await screen.findByText(complexLatex)).toBeInTheDocument();
      expect(screen.getByText('✓')).toBeInTheDocument();
    });
  });

  describe('Malformed Backend Rows & Defensive Fallbacks', () => {
    it('handles row with missing payload and untitled fallback gracefully', async () => {
      api.post.mockResolvedValueOnce({
        data: {
          validCount: 0,
          errorCount: 1,
          rows: [
            {
              index: 2,
              valid: false,
              errors: ['Corrupted row data'],
              // No payload object
            },
          ],
        },
      });

      render(
        <MemoryRouter>
          <ImportPage />
        </MemoryRouter>
      );

      fireEvent.change(screen.getByRole('textbox', { name: /import/i }), { target: { value: 'data' } });
      fireEvent.click(screen.getByRole('button', { name: /Parse/i }));

      expect(await screen.findByText('Untitled')).toBeInTheDocument();
      expect(screen.getByText('Corrupted row data')).toBeInTheDocument();
      expect(screen.getByText('✗')).toBeInTheDocument();
    });

    it('renders 0 problems found when backend returns empty rows array', async () => {
      api.post.mockResolvedValueOnce({
        data: {
          validCount: 0,
          errorCount: 0,
          rows: [],
        },
      });

      render(
        <MemoryRouter>
          <ImportPage />
        </MemoryRouter>
      );

      fireEvent.change(screen.getByRole('textbox', { name: /import/i }), { target: { value: 'headers,only' } });
      fireEvent.click(screen.getByRole('button', { name: /Parse/i }));

      expect(await screen.findByText(/0 problems found \(0 valid\)/i)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Import/i })).not.toBeInTheDocument();
    });
  });

  describe('Event Emission and Navigation', () => {
    it('dispatches prose:import-committed custom event on successful commit and navigates to /profile', async () => {
      const eventListener = vi.fn();
      window.addEventListener('prose:import-committed', eventListener);

      api.post
        .mockResolvedValueOnce({
          data: {
            validCount: 1,
            errorCount: 0,
            rows: [{ index: 2, valid: true, errors: [], payload: { latex: 'Problem 1', topics: ['Math'] } }],
          },
        })
        .mockResolvedValueOnce({
          data: {
            created: 1,
            skipped: 0,
          },
        });

      render(
        <MemoryRouter>
          <ImportPage />
        </MemoryRouter>
      );

      fireEvent.change(screen.getByRole('textbox', { name: /import/i }), { target: { value: 'test,data' } });
      fireEvent.click(screen.getByRole('button', { name: /Parse/i }));

      const commitBtn = await screen.findByRole('button', { name: /Import \(1\)/i });
      fireEvent.click(commitBtn);

      await waitFor(() => {
        expect(eventListener).toHaveBeenCalledTimes(1);
      });

      expect(eventListener.mock.calls[0][0].detail).toEqual({ created: 1, skipped: 0 });

      // Click "Open drafts" link button in success banner
      const openDraftsBtn = screen.getByRole('button', { name: /Open drafts/i });
      fireEvent.click(openDraftsBtn);
      expect(mockNavigate).toHaveBeenCalledWith('/profile');

      window.removeEventListener('prose:import-committed', eventListener);
    });
  });
});
