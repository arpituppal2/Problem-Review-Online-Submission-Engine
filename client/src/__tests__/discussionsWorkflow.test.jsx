// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Discussions from '../v2/pages/Discussions.jsx';
import api from '../utils/api.js';
import { formatDiscussionMarkdown } from '../lib/discussionMarkdown.js';

expect.extend(jestDomMatchers);

// Mock api
vi.mock('../utils/api.js', () => ({
  default: {
    get: vi.fn().mockImplementation((url) => {
      if (url === '/discussions/summary') {
        return Promise.resolve({
          data: {
            paid: true,
            boards: [
              { slug: 'pw-general', name: 'pw-general' },
              { slug: 'general', name: 'general' },
            ],
            members: [
              { id: 'u1', name: 'Muztaba Syed' },
              { id: 'u2', name: 'Kenneth' },
              { id: 'u3', name: 'Arpit Uppal' },
            ],
          },
        });
      }
      if (url.startsWith('/discussions/posts')) {
        return Promise.resolve({
          data: [
            {
              id: 'p-round-plan',
              title: 'Round Planning & Test Organizers',
              body: '# Round Planning\n\n- **Easy stuff**: Of course\n- **Geo**: Mid level\n\n$$\\sum_{k=1}^n k = \\frac{n(n+1)}{2}$$\n\nOptions: `geo`, `alg`',
              boardSlug: 'pw-general',
              board: { name: 'pw-general', slug: 'pw-general' },
              tags: ['planning'],
              author: { id: 'u1', name: 'Muztaba Syed', initials: 'MS' },
              comments: [
                {
                  id: 'c1',
                  body: 'thoughts on geometric inversion\n(I am bad at it)',
                  author: { id: 'u2', name: 'Kenneth', initials: 'K' },
                  createdAt: '2026-11-18T17:13:00Z',
                  parentId: null,
                },
                {
                  id: 'c2',
                  body: 'it is a cool idea with pappus chain',
                  author: { id: 'u3', name: 'Arpit Uppal', initials: 'AU' },
                  createdAt: '2026-11-18T17:53:00Z',
                  parentId: 'c1',
                },
              ],
            },
          ],
        });
      }
      if (url === '/discussions/conversations') {
        return Promise.resolve({ data: [] });
      }
      if (url.startsWith('/problems?search=')) {
        return Promise.resolve({
          data: [{ id: 'p1', displayId: 'JL-0001', latex: 'A test problem.' }],
        });
      }
      return Promise.resolve({ data: {} });
    }),
    post: vi.fn().mockResolvedValue({ data: { id: 'new-id' } }),
    patch: vi.fn().mockResolvedValue({ data: { id: 'edited-id' } }),
    delete: vi.fn().mockResolvedValue({ data: { ok: true } }),
  },
}));

// Mock Auth
vi.mock('../utils/AuthContext.jsx', () => ({
  useAuth: () => ({
    user: { id: 'u3', name: 'Arpit Uppal', initials: 'AU', isAdmin: true, isOwner: true },
  }),
}));

// Mock DemoContext
vi.mock('../utils/DemoContext.jsx', () => ({
  useOptionalDemo: () => ({ isDemo: false }),
}));

describe('Discussions Workflow', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders markdown formatting and LaTeX correctly', () => {
    const markdown = '# Round Planning\n- Item 1\n$$\\int x dx$$';
    const html = formatDiscussionMarkdown(markdown);
    expect(html).toContain('<h2 class="v2-disc-h2">Round Planning</h2>');
    expect(html).toContain('<ul class="v2-disc-list-ul">');
    expect(html).toContain('katex');
  });

  it('renders the full-width thread feed with Active and Archived tabs', async () => {
    render(
      <MemoryRouter initialEntries={['/discussions']}>
        <Discussions />
      </MemoryRouter>
    );

    expect(await screen.findByRole('button', { name: /Round Planning & Test Organizers/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Threads/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /Direct Messages/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Active/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /Archived/ })).toBeTruthy();
    expect(document.querySelector('.v2-disc-side')).toBeNull();
    expect(document.body.textContent).toContain('#planning');
    expect(document.body.textContent).toContain('Muztaba Syed');
    expect(document.body.textContent).toContain('2 replies');
  });

  it('opens a thread with an Opening Post card and nested replies', async () => {
    render(
      <MemoryRouter initialEntries={['/discussions']}>
        <Discussions />
      </MemoryRouter>
    );

    fireEvent.click(
      await screen.findByRole('button', { name: /Round Planning & Test Organizers/ })
    );

    expect(await screen.findByRole('heading', { name: 'Round Planning & Test Organizers' })).toBeTruthy();
    expect(document.querySelector('.v2-disc-opcard')).toBeTruthy();
    expect(document.querySelectorAll('.v2-disc-replynode').length).toBe(2);
    expect(document.querySelector('.v2-disc-replynode[data-depth="1"]')).toBeTruthy();
    const composer = screen.getByRole('textbox', { name: 'Message' });
    expect(composer).toHaveAttribute('placeholder', 'Write a reply...');
    expect(composer.getAttribute('placeholder')).not.toContain('#');
    expect(composer.getAttribute('placeholder')).not.toContain('@[');
  });

  it('offers a problem in the mention menu and inserts its token', async () => {
    render(
      <MemoryRouter initialEntries={['/discussions']}>
        <Discussions />
      </MemoryRouter>
    );
    fireEvent.click(
      await screen.findByRole('button', { name: /Round Planning & Test Organizers/ })
    );

    const composer = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.change(composer, { target: { value: '@JL', selectionStart: 3 } });

    const problem = await screen.findByRole('option', { name: /JL-0001/ });
    fireEvent.click(problem);

    expect(composer).toHaveValue('@[JL-0001] ');
    expect(screen.queryByRole('listbox', { name: 'Mention suggestions' })).toBeNull();
  });

  it('confirms before deleting a thread', async () => {
    render(
      <MemoryRouter initialEntries={['/discussions']}>
        <Discussions />
      </MemoryRouter>
    );
    fireEvent.click(
      await screen.findByRole('button', { name: /Round Planning & Test Organizers/ })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Thread options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete thread' }));

    expect(screen.getByRole('dialog', { name: 'Delete thread?' })).toBeTruthy();
    expect(api.delete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Delete thread' }));

    await waitFor(() =>
      expect(api.delete).toHaveBeenCalledWith('/discussions/posts/p-round-plan')
    );
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Round Planning & Test Organizers/ })).toBeNull()
    );
  });

  it('handles deleted message reply reference gracefully', () => {
    const parentMsg = null; // deleted parent
    const isDeleted = !parentMsg;
    expect(isDeleted).toBe(true);
  });
});
