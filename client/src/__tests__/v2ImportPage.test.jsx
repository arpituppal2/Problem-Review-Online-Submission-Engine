// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ImportPage from '../v2/pages/ImportPage.jsx';
import api from '../utils/api.js';

expect.extend(jestDomMatchers);
afterEach(cleanup);

vi.mock('../utils/api.js', () => ({
  default: {
    post: vi.fn(),
  },
  getApiErrorMessage: (err, fallback) => err?.response?.data?.error?.message || err?.message || fallback,
}));

describe('V2 ImportPage zero-trust suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders initial state with empty textarea, intro, and parse button', () => {
    render(
      <MemoryRouter>
        <ImportPage />
      </MemoryRouter>
    );

    expect(screen.getByRole('textbox', { name: /import/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Parse/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Import/i })).not.toBeInTheDocument();
  });

  it('parses CSV preview and displays rows with status badges', async () => {
    api.post.mockResolvedValueOnce({
      data: {
        validCount: 1,
        errorCount: 1,
        rows: [
          {
            index: 2,
            valid: true,
            errors: [],
            payload: { latex: 'Find all integers $x$', topics: ['Algebra'], difficulty: '5' },
          },
          {
            index: 3,
            valid: false,
            errors: ['Missing topics/tags.'],
            payload: { latex: 'Prove that $\\sqrt{2}$ is irrational', topics: [], difficulty: '8' },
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
    fireEvent.change(textarea, { target: { value: 'content,topics\nFind all integers $x$,Algebra\n' } });

    const parseBtn = screen.getByRole('button', { name: /Parse/i });
    fireEvent.click(parseBtn);

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/import/preview', {
        csv: 'content,topics\nFind all integers $x$,Algebra\n',
      });
    });

    expect(await screen.findByText(/2 problems found/i)).toBeInTheDocument();
    expect(screen.getByText('Find all integers $x$')).toBeInTheDocument();
    expect(screen.getByText('Prove that $\\sqrt{2}$ is irrational')).toBeInTheDocument();
    expect(screen.getByText('Missing topics/tags.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Import \(1\)/i })).toBeInTheDocument();
  });

  it('surfaces backend error message when preview fails', async () => {
    api.post.mockRejectedValueOnce({
      response: {
        status: 400,
        data: { error: { message: 'The file exceeds the 5MB size limit.' } },
      },
    });

    render(
      <MemoryRouter>
        <ImportPage />
      </MemoryRouter>
    );

    const textarea = screen.getByRole('textbox', { name: /import/i });
    fireEvent.change(textarea, { target: { value: 'huge text...' } });
    fireEvent.click(screen.getByRole('button', { name: /Parse/i }));

    expect(await screen.findByText(/The file exceeds the 5MB size limit\./i)).toBeInTheDocument();
  });

  it('commits valid rows and presents success feedback', async () => {
    api.post
      .mockResolvedValueOnce({
        data: {
          validCount: 1,
          errorCount: 0,
          rows: [
            {
              index: 2,
              valid: true,
              errors: [],
              payload: { latex: 'Find all integers $x$', topics: ['Algebra'] },
            },
          ],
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

    const textarea = screen.getByRole('textbox', { name: /import/i });
    fireEvent.change(textarea, { target: { value: 'content,topics\nFind all integers $x$,Algebra\n' } });
    fireEvent.click(screen.getByRole('button', { name: /Parse/i }));

    const commitBtn = await screen.findByRole('button', { name: /Import/i });
    fireEvent.click(commitBtn);

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/import/commit', {
        rows: expect.any(Array),
      });
    });

    expect(await screen.findByText(/Imported 1 problem/i)).toBeInTheDocument();
    expect(textarea).toHaveValue('');
  });
});
