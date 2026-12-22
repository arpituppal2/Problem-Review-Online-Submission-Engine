import { describe, it, expect } from 'vitest';
import {
  canCommentExam,
  canEditExam,
  canManageExamAccess,
  canViewExam,
  examViewerAccess,
  normalizeExamAccess,
} from '../lib/examAccess.js';

const org = { id: 'org-1', ownerId: 'owner-1' };
const member = { id: 'm-1', userId: 'member-1', role: 'contributor', status: 'approved', pageAccess: { exams: true } };
const manager = { id: 'm-2', userId: 'manager-1', role: 'prose_manager', status: 'approved' };
const otherManager = { id: 'm-3', userId: 'manager-2', role: 'prose_manager', status: 'approved', subteamIds: [] };

const exam = (access, extra = {}) => ({
  id: 'exam-1',
  authorId: 'author-1',
  access,
  ...extra,
});

describe('exam access ACL', () => {
  it('leaves legacy exams workspace-visible', () => {
    const legacy = exam(null);
    expect(canViewExam({ exam: legacy, userId: member.userId, membership: member, organization: org })).toBe(true);
  });

  it('shows a private exam to its author and listed people only', () => {
    const privateExam = exam({
      visibility: 'private',
      collaborators: [{ userId: 'viewer-1', role: 'view' }],
      teams: [],
    });

    expect(canViewExam({ exam: privateExam, userId: 'author-1', membership: member, organization: org })).toBe(true);
    expect(canViewExam({ exam: privateExam, userId: 'viewer-1', membership: member, organization: org })).toBe(true);
    expect(canViewExam({ exam: privateExam, userId: 'stranger-1', membership: member, organization: org })).toBe(false);
  });

  it('excludes even a PROSE manager who is not on a private committee', () => {
    const privateExam = exam({ visibility: 'private', collaborators: [], teams: [] });

    expect(canViewExam({ exam: privateExam, userId: otherManager.userId, membership: otherManager, organization: org })).toBe(false);
    expect(canEditExam({ exam: privateExam, userId: otherManager.userId, membership: otherManager, organization: org })).toBe(false);
    expect(canManageExamAccess({ exam: privateExam, userId: otherManager.userId, membership: otherManager, organization: org })).toBe(false);
  });

  it('lets a manager see staff-only and workspace exams', () => {
    const staffExam = exam({ visibility: 'staff', collaborators: [], teams: [] });
    const workspaceExam = exam({ visibility: 'workspace', collaborators: [], teams: [] });

    expect(canViewExam({ exam: staffExam, userId: manager.userId, membership: manager, organization: org })).toBe(true);
    expect(canViewExam({ exam: workspaceExam, userId: manager.userId, membership: manager, organization: org })).toBe(true);
    expect(canViewExam({ exam: staffExam, userId: member.userId, membership: member, organization: org })).toBe(false);
  });

  it('separates view, comment, edit, and manage', () => {
    const make = (role) => exam({ visibility: 'private', collaborators: [{ userId: 'person-1', role }], teams: [] });
    const ctx = { userId: 'person-1', membership: member, organization: org };

    expect(canViewExam({ exam: make('view'), ...ctx })).toBe(true);
    expect(canCommentExam({ exam: make('view'), ...ctx })).toBe(false);
    expect(canEditExam({ exam: make('view'), ...ctx })).toBe(false);
    expect(canManageExamAccess({ exam: make('view'), ...ctx })).toBe(false);

    expect(canCommentExam({ exam: make('comment'), ...ctx })).toBe(true);
    expect(canEditExam({ exam: make('comment'), ...ctx })).toBe(false);

    expect(canEditExam({ exam: make('edit'), ...ctx })).toBe(true);
    expect(canManageExamAccess({ exam: make('edit'), ...ctx })).toBe(false);

    expect(canManageExamAccess({ exam: make('manage'), ...ctx })).toBe(true);
  });

  it('grants access through a subteam and removes it when the membership changes', () => {
    const teamExam = exam({
      visibility: 'private',
      collaborators: [],
      teams: [{ teamId: 'team-secret', role: 'comment' }],
    });
    const onTeam = { ...member, subteamIds: ['team-secret'] };

    expect(canViewExam({ exam: teamExam, userId: member.userId, membership: onTeam, organization: org })).toBe(true);
    expect(canCommentExam({ exam: teamExam, userId: member.userId, membership: onTeam, organization: org })).toBe(true);
    expect(canEditExam({ exam: teamExam, userId: member.userId, membership: onTeam, organization: org })).toBe(false);
    expect(canViewExam({ exam: teamExam, userId: member.userId, membership: member, organization: org })).toBe(false);
  });

  it('publishes viewer capabilities without exposing a manager bypass for private exams', () => {
    const privateExam = exam({ visibility: 'private', collaborators: [{ userId: 'viewer-1', role: 'view' }], teams: [] });
    const viewer = examViewerAccess({
      exam: privateExam,
      userId: 'viewer-1',
      membership: member,
      organization: org,
    });
    expect(viewer).toMatchObject({
      role: 'view',
      visibility: 'private',
      canView: true,
      canEdit: false,
      canComment: false,
      canManageAccess: false,
    });

    const hidden = examViewerAccess({
      exam: privateExam,
      userId: otherManager.userId,
      membership: otherManager,
      organization: org,
    });
    expect(hidden.canView).toBe(false);
    expect(hidden.role).toBe(null);
  });

  it('normalizes visibility, roles, and duplicate people/teams', () => {
    expect(normalizeExamAccess({ visibility: 'staff' })).toMatchObject({
      visibility: 'staff',
      collaborators: [],
      teams: [],
    });

    const access = normalizeExamAccess({
      visibility: 'nonsense',
      collaborators: [
        { userId: 'a', role: 'edit' },
        { userId: 'a', role: 'manage' },
        { userId: 'b', role: 'nonsense' },
      ],
      teams: [
        { teamId: 't1', role: 'comment' },
        { teamId: 't1', role: 'view' },
      ],
    });

    expect(access.visibility).toBe('workspace');
    expect(access.collaborators).toEqual([
      { userId: 'a', role: 'edit' },
      { userId: 'b', role: 'view' },
    ]);
    expect(access.teams).toEqual([{ teamId: 't1', role: 'comment' }]);
  });
});
