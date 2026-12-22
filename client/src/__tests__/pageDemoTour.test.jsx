// @vitest-environment jsdom
// Vitest compiles this test with the classic JSX runtime.
// eslint-disable-next-line no-unused-vars, unused-imports/no-unused-imports
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import PageDemoModal from '../v2/components/PageDemoModal.jsx';
import Header from '../v2/shell/Header.jsx';

describe('PageDemoTour / PageDemoModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    document.querySelectorAll('.v2-inbox-test-target').forEach((node) => node.remove());
  });

  it('does not render when open is false', () => {
    render(
      <MemoryRouter initialEntries={['/home']}>
        <PageDemoModal open={false} onClose={vi.fn()} />
      </MemoryRouter>
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('renders interactive step 1 on /home and guides user through steps', () => {
    const onClose = vi.fn();
    render(
      <MemoryRouter initialEntries={['/home']}>
        <PageDemoModal open={true} onClose={onClose} />
      </MemoryRouter>
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog).not.toBeNull();
    expect(screen.getByText('Step 1 of 7')).not.toBeNull();
    expect(screen.getByText('Command Hub')).not.toBeNull();
    expect(screen.getByText('Skip')).not.toBeNull();

    // Advance to step 2
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Step 2 of 7')).not.toBeNull();
    expect(screen.getByText('Needs Your Review')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Back' })).not.toBeNull();

    // Go back to step 1
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('Step 1 of 7')).not.toBeNull();
    expect(screen.getByText('Command Hub')).not.toBeNull();

    // Skip closes the tour
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows the Enter hint and advances once from the keyboard', () => {
    render(
      <MemoryRouter initialEntries={['/home']}>
        <PageDemoModal open={true} onClose={vi.fn()} />
      </MemoryRouter>
    );

    expect(screen.getByLabelText('Press Enter')).not.toBeNull();

    // A focused Next button advances once; the global shortcut must not also run.
    const next = screen.getByRole('button', { name: 'Next' });
    next.focus();
    fireEvent.keyDown(next, { key: 'Enter' });
    expect(screen.getByText('Step 2 of 7')).not.toBeNull();

    fireEvent.keyDown(window, { key: 'Enter' });
    expect(screen.getByText('Step 3 of 7')).not.toBeNull();
  });

  it('closes the last step on Enter instead of restarting the tour', () => {
    const onClose = vi.fn();
    render(
      <MemoryRouter initialEntries={['/inbox']}>
        <PageDemoModal open={true} onClose={onClose} />
      </MemoryRouter>
    );

    for (let i = 0; i < 4; i += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    }
    expect(screen.getByText('Step 5 of 5')).not.toBeNull();

    const gotIt = screen.getByRole('button', { name: 'Got it' });
    gotIt.focus();
    fireEvent.keyDown(gotIt, { key: 'Enter' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Step 5 of 5')).not.toBeNull();
  });

  it('closes the last step from Enter outside the card', () => {
    const onClose = vi.fn();
    render(
      <MemoryRouter initialEntries={['/inbox']}>
        <PageDemoModal open={true} onClose={onClose} />
      </MemoryRouter>
    );

    for (let i = 0; i < 4; i += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    }
    expect(screen.getByText('Step 5 of 5')).not.toBeNull();

    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Step 5 of 5')).not.toBeNull();
  });

  it('closes tour when pressing Escape key', () => {
    const onClose = vi.fn();
    render(
      <MemoryRouter initialEntries={['/inbox']}>
        <PageDemoModal open={true} onClose={onClose} />
      </MemoryRouter>
    );

    expect(screen.getByText('Step 1 of 5')).not.toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('completes the tour on the last step with Got it', () => {
    const onClose = vi.fn();
    render(
      <MemoryRouter initialEntries={['/inbox']}>
        <PageDemoModal open={true} onClose={onClose} />
      </MemoryRouter>
    );

    // Walk to the final step.
    expect(screen.getByText('Step 1 of 5')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.getByText('Step 5 of 5')).not.toBeNull();
    const gotItBtn = screen.getByRole('button', { name: 'Got it' });
    expect(gotItBtn).not.toBeNull();

    fireEvent.click(gotItBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('opens the page tour from the shared header help control', () => {
    render(
      <MemoryRouter initialEntries={['/inventory']}>
        <Header crumbs={<b>Inventory</b>} />
      </MemoryRouter>
    );

    const help = screen.getByRole('button', { name: 'Interactive guide & tips' });
    expect(help.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(help);
    expect(help.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('dialog')).not.toBeNull();
    expect(screen.getByText('Add to the Bank')).not.toBeNull();
  });

  it('spotlights review issues in the problem record tour', () => {
    render(
      <MemoryRouter initialEntries={['/problem/p1']}>
        <PageDemoModal open={true} onClose={vi.fn()} />
      </MemoryRouter>
    );

    expect(screen.getByText('Step 1 of 6')).not.toBeNull();
    for (let i = 0; i < 4; i += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    }
    expect(screen.getByText('Step 5 of 6')).not.toBeNull();
    expect(screen.getByText('Review Issues')).not.toBeNull();
  });

  it('gives the archive its own guide instead of the navigation rail tour', () => {
    render(
      <MemoryRouter initialEntries={['/archive?tab=archived']}>
        <PageDemoModal open={true} onClose={vi.fn()} />
      </MemoryRouter>
    );

    expect(screen.getByText('Step 1 of 5')).not.toBeNull();
    expect(screen.getByText('Three Archive Views')).not.toBeNull();
    expect(screen.queryByText('Navigation Rail')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Filter, Sort, Resize')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Read the Decision Trail')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Inspect or Restore')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Search from Here — or Anywhere')).not.toBeNull();
    expect(screen.getByText(/universal search/i)).not.toBeNull();
  });

  it('lets a shared header pin a page-specific guide', () => {
    render(
      <MemoryRouter initialEntries={['/archive']}>
        <Header crumbs={<b>Archive</b>} demoGuideKey="archive" />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Interactive guide & tips' }));
    expect(screen.getByText('Three Archive Views')).not.toBeNull();
    expect(screen.queryByText('Navigation Rail')).toBeNull();
  });

  it('supports customGuideKey for specialized pages like exams editor', () => {
    render(
      <MemoryRouter initialEntries={['/exams']}>
        <PageDemoModal open={true} onClose={vi.fn()} customGuideKey="examEditor" />
      </MemoryRouter>
    );

    expect(screen.getByText('Step 1 of 8')).not.toBeNull();
    expect(screen.getByText('Paper Files')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('LaTeX Source')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Problem Tokens & Labels')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Images & Diagrams')).not.toBeNull();
  });

  it('routes New Exam and Test-solve results to their own guides', () => {
    const first = render(
      <MemoryRouter initialEntries={['/exams/new']}>
        <PageDemoModal open={true} onClose={vi.fn()} />
      </MemoryRouter>
    );
    expect(screen.getByText('Step 1 of 4')).not.toBeNull();
    expect(screen.getByText('Create an Exam')).not.toBeNull();
    first.unmount();

    render(
      <MemoryRouter initialEntries={['/exams/exam-2/testsolve/results']}>
        <PageDemoModal open={true} onClose={vi.fn()} />
      </MemoryRouter>
    );
    expect(screen.getByText('Step 1 of 6')).not.toBeNull();
    expect(screen.getByText('Test-solve Results')).not.toBeNull();
  });

  it('covers the full Write Problem authoring flow', () => {
    render(
      <MemoryRouter initialEntries={['/write']}>
        <PageDemoModal open={true} onClose={vi.fn()} />
      </MemoryRouter>
    );

    expect(screen.getByText('Step 1 of 9')).not.toBeNull();
    expect(screen.getByText('Problem Statement')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Insert an Image or Diagram')).not.toBeNull();
  });

  it('runs a tour action against the real target when its step becomes active', async () => {
    const mount = (tag, className) => {
      const node = document.createElement(tag);
      node.className = `${className} v2-inbox-test-target`;
      document.body.appendChild(node);
      return node;
    };
    mount('div', 'v2-inbox-tools');
    mount('div', 'v2-inbox-list');
    const row = mount('button', 'v2-inbox-row');
    mount('div', 'v2-inbox-detail');
    mount('div', 'v2-inbox-resizer');
    const onRowClick = vi.fn();
    row.addEventListener('click', onRowClick);

    render(
      <MemoryRouter initialEntries={['/inbox']}>
        <PageDemoModal open={true} onClose={vi.fn()} />
      </MemoryRouter>
    );

    expect(screen.getByText('Filter the Feed')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Open a Notification')).not.toBeNull();

    await waitFor(() => expect(onRowClick).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Step 3 of 5')).not.toBeNull();
  });
});
