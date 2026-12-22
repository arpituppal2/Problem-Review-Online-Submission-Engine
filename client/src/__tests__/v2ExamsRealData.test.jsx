// @vitest-environment jsdom
// Vitest compiles this test with the classic JSX runtime.
// eslint-disable-next-line no-unused-vars, unused-imports/no-unused-imports
import React, { forwardRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));
const demo = vi.hoisted(() => ({ isDemo: false }));
const auth = vi.hoisted(() => ({ user: { id: 'u1', firstName: 'Test', lastName: 'User' } }));
vi.mock('../utils/api.js', () => ({ default: api }));
vi.mock('../utils/DemoContext.jsx', () => ({ useDemo: () => demo }));
vi.mock('../utils/AuthContext.jsx', () => ({ useAuth: () => auth }));
vi.mock('../components/latex/LatexEditor.jsx', () => ({ default: forwardRef(({ value, label }, ref) => <textarea ref={ref} aria-label={label} value={value} readOnly />) }));
vi.mock('../components/KatexRenderer.jsx', () => ({ default: ({ latex }) => <span>{latex}</span> }));

import Exams from '../v2/pages/Exams.jsx';
import ExamDetail from '../v2/pages/ExamDetail.jsx';
import ExamEditor from '../v2/pages/ExamEditor.jsx';

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  demo.isDemo = false;
  auth.user = { id: 'u1', firstName: 'Test', lastName: 'User' };
});

function show(path, element) {
  const routePath = path === '/exams' ? '/exams' : path.endsWith('/edit') ? '/exams/:id/edit' : '/exams/:id';
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/exams" element={<Exams />} />
        <Route path={routePath} element={element} />
        <Route path="/exams/:id/testsolve" element={<div>Test-solve invite</div>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('exam real-data boundaries', () => {
  it('shows an empty real workspace without sample exams', async () => {
    api.get.mockResolvedValue({ data: [] });
    show('/exams', <Exams />);
    expect(await screen.findByText(/No exams yet/)).toBeTruthy();
    expect(screen.queryByText(/Riverside Open 2026 Individual|LAMT 2026 Individual/)).toBeNull();
  });

  it('shows an error without replacing real exams with fixtures', async () => {
    api.get.mockRejectedValue(new Error('offline'));
    show('/exams', <Exams />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not load exams/i);
    expect(screen.queryByText(/Riverside Open 2026 Individual|LAMT 2026 Individual/)).toBeNull();
    expect(screen.queryByText(/No exams yet/)).toBeNull();
  });

  it('still permits sample exams in demo mode', async () => {
    demo.isDemo = true;
    api.get.mockResolvedValue({ data: [] });
    show('/exams', <Exams />);
    expect(await screen.findByText(/Riverside Open 2026 Individual/)).toBeTruthy();
  });

  it('switches from the project table to the lifecycle board', async () => {
    const examRows = [
      {
        id: 'exam-1',
        name: 'First exam',
        roundName: 'Review Run',
        lifecycle: 'Draft',
        sections: [{ slotCount: 2 }],
        assignedCount: 1,
        priority: 'High',
        targetDate: '2026-10-30T12:00:00.000Z',
        updatedAt: '2026-11-09T12:00:00.000Z',
        lead: { id: 'u1', firstName: 'Alice', lastName: 'Chen', initials: 'AC' },
        leadIds: ['u1', 'u2'],
        leads: [
          { id: 'u1', firstName: 'Alice', lastName: 'Chen', initials: 'AC' },
          { id: 'u2', firstName: 'Ben', lastName: 'Okafor', initials: 'BO' },
        ],
      },
      {
        id: 'exam-2',
        name: 'Second exam',
        roundName: 'Team',
        lifecycle: 'Review',
        sections: [{ slotCount: 2 }],
        assignedCount: 2,
        priority: 'Medium',
        lead: { id: 'u2', firstName: 'Ravi', lastName: 'Menon', initials: 'RM' },
      },
      {
        id: 'exam-3',
        name: 'Third exam',
        roundName: 'Guts',
        lifecycle: 'Published',
        sections: [{ slotCount: 2 }],
        assignedCount: 2,
        priority: 'Low',
      },
    ];
    api.get.mockResolvedValue({ data: examRows });

    const view = show('/exams', <Exams />);
    await screen.findByText('First exam');
    expect(screen.getByRole('columnheader', { name: 'Updated' })).toBeTruthy();
    expect(screen.getByTitle('Alice Chen, Ben Okafor')).toBeTruthy();
    expect(screen.getByText('Alice Chen +1')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Board view' }));
    const board = view.container.querySelector('.v2-exam-board');
    expect(board).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Board view' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(board).getByText('Drafting')).toBeTruthy();
    expect(within(board).getByText('In review')).toBeTruthy();
    expect(within(board).getByText('Published')).toBeTruthy();
    expect(within(board).getByText('First exam')).toBeTruthy();
    expect(within(board).getByText('Second exam')).toBeTruthy();
    expect(within(board).getByText('Third exam')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'List view' }));
    expect(view.container.querySelector('.v2-exam-table')).toBeTruthy();
  });

  it('lets the display menu hide and restore a list column', async () => {
    api.get.mockResolvedValue({
      data: [
        {
          id: 'exam-1',
          name: 'First exam',
          lifecycle: 'Draft',
          sections: [{ slotCount: 1 }],
          assignedCount: 0,
          priority: 'High',
        },
      ],
    });

    const view = show('/exams', <Exams />);
    await screen.findByText('First exam');
    fireEvent.click(screen.getByRole('button', { name: 'Display options' }));

    const priorityChip = screen.getByRole('button', { name: 'Priority' });
    expect(priorityChip.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(priorityChip);

    const head = view.container.querySelector('.v2-exam-table__head');
    expect(within(head).queryByText('Priority')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(within(head).getByText('Priority')).toBeTruthy();
  });

  it('does not expose a sample editor when loading a real exam fails', async () => {
    api.get.mockRejectedValue(new Error('offline'));
    show('/exams/real-exam/edit', <ExamEditor />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not load this exam/i);
    expect(screen.queryByText(/Riverside Open 2026 Individual|LAMT 2026 Individual/)).toBeNull();
    expect(screen.queryByLabelText('Exam LaTeX')).toBeNull();
  });

  it('renders an actual empty exam without sample problems or a made-up date', async () => {
    api.get.mockResolvedValue({ data: { id: 'real-exam', name: 'Real exam', sections: [{ slotCount: 1 }], examProblemAssignments: [] } });
    show('/exams/real-exam/edit', <ExamEditor />);
    expect((await screen.findAllByText('Real exam')).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/Two weights/)).toBeNull();
    expect(screen.queryByText(/March 14, 2026/)).toBeNull();
  });

  it('opens the real exam overview with properties and no raw editor', async () => {
    const realExam = {
      id: 'real-exam',
      name: 'Real exam',
      lifecycle: 'Draft',
      sections: [{ slotCount: 2 }],
      examProblemAssignments: [],
      priority: 'High',
      author: { id: 'u1', firstName: 'Test', lastName: 'User', initials: 'TU' },
    };
    api.get.mockImplementation((url) => {
      if (url.endsWith('/comments') || url.endsWith('/revisions') || url.endsWith('/workspace/roster')) {
        return Promise.resolve({ data: [] });
      }
      return Promise.resolve({ data: realExam });
    });
    const view = show('/exams/real-exam', <ExamDetail />);
    expect(await screen.findByRole('heading', { name: 'Real exam' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Properties' })).toBeTruthy();
    const readinessHead = screen.getByRole('heading', { name: 'Paper slots' }).closest('.v2-exam-panel__head');
    expect(readinessHead.querySelector('.v2-exam-readiness-grid')).toBeTruthy();
    const composer = view.container.querySelector('.v2-exam-commentbox.ui-composer');
    expect(composer.querySelector('.ui-composer__input + .ui-composer__foot .ui-composer__send')).toBeTruthy();
    expect(screen.queryByLabelText('Exam LaTeX')).toBeNull();
  });

  it('keeps collaboration properties read-only for a view-only member', async () => {
    // Not the author, no edit grant: the server rejects PATCH, so the client
    // must not offer controls it cannot save.
    auth.user = { id: 'u9', firstName: 'Reader', lastName: 'Only' };
    const realExam = {
      id: 'real-exam',
      name: 'Real exam',
      lifecycle: 'Draft',
      sections: [{ slotCount: 2 }],
      examProblemAssignments: [],
      priority: 'High',
      targetDate: '2026-10-24T12:00:00.000Z',
      author: { id: 'u1', firstName: 'Test', lastName: 'User', initials: 'TU' },
    };
    api.get.mockImplementation((url) => {
      if (url.endsWith('/comments') || url.endsWith('/revisions') || url.endsWith('/workspace/roster')) {
        return Promise.resolve({ data: [] });
      }
      return Promise.resolve({ data: realExam });
    });

    show('/exams/real-exam', <ExamDetail />);
    await screen.findByRole('heading', { name: 'Real exam' });

    expect(screen.getByLabelText('Target date').disabled).toBe(true);
    expect(screen.getByRole('button', { name: /High/ }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: /Add leads/ }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: /Drafting/ }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: /Edit exam details/ }).disabled).toBe(true);
    expect(screen.queryByText(/Anyone can update/)).toBeNull();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it('puts Edit in the Properties header and edits details and collaboration fields together', async () => {
    const realExam = {
      id: 'real-exam',
      name: 'Real exam',
      competition: 'LAMT',
      roundName: 'Quick Review',
      lifecycle: 'Draft',
      sections: [{ slotCount: 2 }],
      examProblemAssignments: [],
      priority: 'High',
      targetDate: null,
      testsolveStatus: 'none',
      author: { id: 'u1', firstName: 'Test', lastName: 'User', initials: 'TU' },
    };
    const roster = [
      { userId: 'u2', name: 'Mira Lead' },
      { userId: 'u3', name: 'Omar Second' },
    ];
    api.get.mockImplementation((url) => {
      if (url.endsWith('/workspace/roster')) return Promise.resolve({ data: roster });
      if (url.endsWith('/comments') || url.endsWith('/revisions')) return Promise.resolve({ data: [] });
      return Promise.resolve({ data: realExam });
    });
    api.put.mockResolvedValue({ data: { ...realExam, name: 'Renamed exam' } });
    api.patch.mockResolvedValue({
      data: { ...realExam, priority: 'Urgent', leadId: 'u2', targetDate: '2026-12-01T12:00:00.000Z' },
    });

    show('/exams/real-exam', <ExamDetail />);
    await screen.findByRole('heading', { name: 'Real exam' });

    expect(screen.queryByText(/share of paper slots that are filled/i)).toBeNull();
    expect(screen.queryByText('Click a value to edit it.')).toBeNull();
    expect(screen.getByRole('button', { name: /Preview test-solve/i })).toBeTruthy();
    const rail = screen.getByLabelText('Exam properties');
    const header = within(rail).getByRole('heading', { name: 'Properties' }).closest('.v2-exam-rail__head');
    fireEvent.click(within(header).getByRole('button', { name: /Edit/ }));

    const dialog = await screen.findByRole('dialog', { name: 'Edit exam details' });
    fireEvent.change(within(dialog).getByLabelText('Exam name'), { target: { value: 'Renamed exam' } });
    fireEvent.change(within(dialog).getByLabelText('Priority'), { target: { value: 'Urgent' } });
    fireEvent.click(within(dialog).getByLabelText('Mira Lead'));
    fireEvent.click(within(dialog).getByLabelText('Omar Second'));
    fireEvent.change(within(dialog).getByLabelText('Target date'), { target: { value: '2026-12-01' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save details' }));

    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/exams/real-exam', expect.objectContaining({ name: 'Renamed exam' }))
    );
    expect(api.patch).toHaveBeenCalledWith('/exams/real-exam', {
      priority: 'Urgent',
      targetDate: expect.stringMatching(/^2026-12-01T/),
      leadIds: ['u2', 'u3'],
    });
  });

  it('offers the test-solver handoff from Properties', async () => {
    const exam = {
      id: 'invite-exam',
      name: 'Invite exam',
      lifecycle: 'Draft',
      sections: [{ slotCount: 1 }],
      examProblemAssignments: [],
      testsolveStatus: 'none',
      author: { id: 'u1', firstName: 'Test', lastName: 'User', initials: 'TU' },
    };
    api.get.mockImplementation((url) => {
      if (url.endsWith('/comments') || url.endsWith('/revisions') || url.endsWith('/workspace/roster')) {
        return Promise.resolve({ data: [] });
      }
      return Promise.resolve({ data: exam });
    });

    show('/exams/invite-exam', <ExamDetail />);
    await screen.findByRole('heading', { name: 'Invite exam' });
    fireEvent.click(screen.getByRole('button', { name: /Send to test-solvers/ }));
    expect(await screen.findByText('Test-solve invite')).toBeTruthy();
  });

  it('offers the transitions a published exam still has', async () => {
    const exam = {
      id: 'published-exam',
      name: 'Published exam',
      lifecycle: 'Published',
      sections: [{ slotCount: 1 }],
      examProblemAssignments: [],
      author: { id: 'u1', firstName: 'Test', lastName: 'User', initials: 'TU' },
    };
    api.get.mockImplementation((url) => {
      if (url.endsWith('/comments') || url.endsWith('/revisions') || url.endsWith('/workspace/roster'))
        return Promise.resolve({ data: [] });
      return Promise.resolve({ data: exam });
    });
    api.post.mockResolvedValue({ data: exam });

    show('/exams/published-exam', <ExamDetail />);
    await screen.findByRole('heading', { name: 'Published exam' });
    fireEvent.click(screen.getByRole('button', { name: /^Published$/ }));

    expect(screen.getByRole('button', { name: 'Send back to review' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Return to draft' }));
    expect(api.post).toHaveBeenCalledWith(
      expect.stringContaining('/lifecycle'),
      expect.objectContaining({ action: 'unpublish' })
    );
  });

  it('searches the lead roster and keeps more than one lead selected', async () => {
    const exam = {
      id: 'lead-exam',
      name: 'Lead exam',
      lifecycle: 'Draft',
      sections: [{ slotCount: 1 }],
      examProblemAssignments: [],
      lead: { id: 'u1', firstName: 'Test', lastName: 'User', initials: 'TU' },
      author: { id: 'u1', firstName: 'Test', lastName: 'User', initials: 'TU' },
    };
    const roster = [
      { userId: 'u2', name: 'Ricky Hu' },
      { userId: 'u3', name: 'Andrew Li' },
      { userId: 'u4', name: 'Richard Guo' },
    ];
    api.get.mockImplementation((url) => {
      if (url.endsWith('/workspace/roster')) return Promise.resolve({ data: roster });
      if (url.endsWith('/comments') || url.endsWith('/revisions'))
        return Promise.resolve({ data: [] });
      return Promise.resolve({ data: exam });
    });

    api.patch.mockResolvedValue({
      data: {
        ...exam,
        leadIds: ['u1', 'u2'],
        leads: [
          exam.lead,
          { id: 'u2', firstName: 'Ricky', lastName: 'Hu', initials: 'RH' },
        ],
      },
    });

    show('/exams/lead-exam', <ExamDetail />);
    await screen.findByRole('heading', { name: 'Lead exam' });
    fireEvent.click(screen.getByRole('button', { name: /Test User/ }));

    const search = screen.getByLabelText('Search for a lead');
    expect(screen.getByRole('button', { name: 'Ricky Hu' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Richard Guo' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Ricky Hu' }));
    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith('/exams/lead-exam', { leadIds: ['u1', 'u2'] })
    );
    expect(await screen.findByRole('button', { name: /Test User, Ricky Hu/ })).toBeTruthy();

    fireEvent.change(search, { target: { value: 'rich' } });
    expect(screen.getByRole('button', { name: 'Richard Guo' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ricky Hu' })).toBeNull();

    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(screen.getByText(/No one matches/)).toBeTruthy();
  });

  it('keeps diagrams and source images out of exam problem rows', async () => {
    const latex = String.raw`Let $ABC$ be an acute triangle.\n\begin{tikzpicture}\n\draw (0,0) -- (3,0) -- (0,4) -- cycle;\n\end{tikzpicture}\n![Diagram](data:image/png;base64,AAAA)\nFind $AT^2$.`;
    const exam = {
      id: 'diagram-exam',
      name: 'Diagram exam',
      lifecycle: 'Draft',
      sections: [{ slotCount: 1 }],
      examProblemAssignments: [
        {
          id: 'slot-1',
          sectionIndex: 0,
          slotIndex: 0,
          problemId: 'p-1',
          pinnedContent: { displayId: 'AC-0001', latex, eloRating: 1800 },
        },
      ],
      author: { id: 'u1', firstName: 'Test', lastName: 'User', initials: 'TU' },
    };
    api.get.mockImplementation((url) => {
      if (url.endsWith('/comments') || url.endsWith('/revisions') || url.endsWith('/workspace/roster')) {
        return Promise.resolve({ data: [] });
      }
      return Promise.resolve({ data: exam });
    });

    const view = show('/exams/diagram-exam', <ExamDetail />);
    await screen.findByRole('heading', { name: 'Diagram exam' });

    const title = view.container.querySelector('.v2-exam-slot-preview__title');
    expect(title.textContent).toContain('Let');
    expect(title.textContent).toContain('Find');
    expect(title.textContent).not.toContain('tikzpicture');
    expect(title.textContent).not.toContain('data:image');
    expect(title.innerHTML).not.toContain('<img');
  });

  it('shows every person who touched the exam in the activity feed', async () => {
    const exam = {
      id: 'people-exam',
      name: 'People exam',
      lifecycle: 'Draft',
      createdAt: '2026-02-21T10:00:00.000Z',
      sections: [{ slotCount: 1 }],
      examProblemAssignments: [],
      author: { id: 'u1', firstName: 'Alice', lastName: 'Chen', initials: 'AC' },
    };
    api.get.mockImplementation((url) => {
      if (url.endsWith('/revisions')) {
        return Promise.resolve({
          data: [
            {
              id: 'r1',
              version: 2,
              createdAt: '2026-02-22T10:00:00.000Z',
              user: { id: 'u2', firstName: 'Ravi', lastName: 'Menon', initials: 'RM' },
              changes: { name: 'People exam' },
            },
          ],
        });
      }
      if (url.endsWith('/comments')) {
        return Promise.resolve({
          data: [
            {
              id: 'c1',
              createdAt: '2026-02-23T10:00:00.000Z',
              user: { id: 'u3', firstName: 'Priya', lastName: 'Shah', initials: 'PS' },
              body: 'Checked the wording.',
            },
          ],
        });
      }
      if (url.endsWith('/workspace/roster')) return Promise.resolve({ data: [] });
      return Promise.resolve({ data: exam });
    });

    show('/exams/people-exam', <ExamDetail />);
    await screen.findByRole('heading', { name: 'People exam' });

    const panel = screen.getByRole('heading', { name: 'Activity' }).closest('.v2-exam-panel');
    expect(within(panel).getByText('Alice Chen')).toBeTruthy();
    expect(within(panel).getByText('Ravi Menon')).toBeTruthy();
    expect(within(panel).getByText('Priya Shah')).toBeTruthy();
    expect(panel.querySelectorAll('.v2-exam-timeline__avatar')).toHaveLength(3);
  });

  it('shows every set of a multi-section paper with Elo, not difficulty', async () => {
    const assignment = (sectionIndex, slotIndex, displayId, eloRating) => ({
      id: `${sectionIndex}-${slotIndex}`,
      sectionIndex,
      slotIndex,
      problemId: `p-${displayId}`,
      pinnedContent: { displayId, latex: `Problem ${displayId}`, eloRating, difficulty: 7 },
    });
    const guts = {
      id: 'guts',
      name: 'Guts round',
      lifecycle: 'Draft',
      sections: [
        { name: 'Alpha', slotCount: 3 },
        { name: 'Beta', slotCount: 3 },
      ],
      examProblemAssignments: [
        assignment(0, 0, 'GA-0001', 1500),
        assignment(0, 1, 'GA-0002', 1600),
        assignment(0, 2, 'GA-0003', 1700),
        assignment(1, 0, 'GA-0004', 1800),
        assignment(1, 1, 'GA-0005', 1900),
        assignment(1, 2, 'GA-0006', 2000),
      ],
      author: { id: 'u1', firstName: 'Test', lastName: 'User', initials: 'TU' },
    };
    api.get.mockImplementation((url) => {
      if (url.endsWith('/comments') || url.endsWith('/revisions') || url.endsWith('/workspace/roster')) {
        return Promise.resolve({ data: [] });
      }
      return Promise.resolve({ data: guts });
    });

    const view = show('/exams/guts', <ExamDetail />);
    await screen.findByRole('heading', { name: 'Guts round' });

    expect(view.container.querySelectorAll('.v2-exam-slot-preview__row')).toHaveLength(6);
    expect(screen.getByText(/Set 1/)).toBeTruthy();
    expect(screen.getByText(/Set 2/)).toBeTruthy();
    expect(screen.queryByText(/\/10$/)).toBeNull();
    expect(screen.getByText(/1,500/)).toBeTruthy();
  });

  it('shares a private exam with a named person and an explicit role', async () => {
    const realExam = {
      id: 'secret-exam',
      name: 'Power Round',
      lifecycle: 'Draft',
      sections: [{ slotCount: 2 }],
      examProblemAssignments: [],
      authorId: 'u1',
      author: { id: 'u1', firstName: 'Test', lastName: 'User', initials: 'TU' },
      access: { visibility: 'private', collaborators: [], teams: [] },
      viewerAccess: { role: 'author', canView: true, canEdit: true, canComment: true, canManageAccess: true },
    };
    const roster = [
      { userId: 'u1', name: 'Test User' },
      { userId: 'u2', name: 'Mira Committee' },
    ];
    api.get.mockImplementation((url) => {
      if (url.endsWith('/workspace/roster')) return Promise.resolve({ data: roster });
      if (url.endsWith('/subteams')) return Promise.resolve({ data: { subteams: [{ id: 't1', name: 'Power Committee' }] } });
      if (url.endsWith('/comments') || url.endsWith('/revisions')) return Promise.resolve({ data: [] });
      return Promise.resolve({ data: realExam });
    });
    const savedAccess = {
      visibility: 'staff',
      collaborators: [{ userId: 'u2', role: 'edit' }],
      teams: [],
    };
    api.patch.mockResolvedValue({
      data: {
        access: savedAccess,
        viewerAccess: { role: 'author', canView: true, canEdit: true, canComment: true, canManageAccess: true },
        revision: 2,
      },
    });

    show('/exams/secret-exam', <ExamDetail />);
    await screen.findByRole('heading', { name: 'Power Round' });
    expect(screen.getByText(/Hidden from managers who are not listed/)).toBeTruthy();
    expect(screen.getByText(/Private · Only you/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Share exam' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Manage access/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Who can see this paper?' });
    fireEvent.click(within(dialog).getByRole('radio', { name: /Staff only/ }));
    fireEvent.change(within(dialog).getByLabelText('Role for new person'), { target: { value: 'edit' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add person' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save access' }));

    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith('/exams/secret-exam/access', {
        visibility: 'staff',
        collaborators: [{ userId: 'u2', role: 'edit' }],
        teams: [],
      })
    );
  });
});
