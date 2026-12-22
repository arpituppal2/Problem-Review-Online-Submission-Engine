import { describe, expect, it } from 'vitest';
import {
  findScratchpadDraft,
  normalizeShareRecipientIds,
  scratchpadFiles,
  sharedDraftPayload,
} from '../lib/draftSharing.js';

describe('draft sharing', () => {
  it('deduplicates and caps recipients without ever sharing with the owner', () => {
    const ids = normalizeShareRecipientIds(
      ['u2', ' u2 ', '', null, 'u3', 'owner', 'u4'],
      { excludeUserId: 'owner', limit: 3 }
    );

    expect(ids).toEqual(['u2', 'u3', 'u4']);
    expect(normalizeShareRecipientIds('u2')).toEqual([]);
    expect(normalizeShareRecipientIds(['a', 'b'], { limit: 1 })).toEqual(['a']);
  });

  it('finds only a real draft in the owner scratchpad', () => {
    const prefs = {
      scratchpad: {
        files: [
          { id: 'd1', name: 'One', content: 'x' },
          { id: 'd2', name: 'Two', content: 'y' },
        ],
      },
    };

    expect(findScratchpadDraft(prefs, 'd2')?.name).toBe('Two');
    expect(findScratchpadDraft(prefs, 'missing')).toBeNull();
    expect(findScratchpadDraft({}, 'd1')).toBeNull();
    expect(scratchpadFiles({ scratchpad: { files: 'not-an-array' } })).toEqual([]);
  });

  it('publishes the draft fields plus the sharer, never the owner preferences', () => {
    const payload = sharedDraftPayload({
      file: {
        id: 'd1',
        name: 'Inradius',
        content: 'Let $I$ be the incenter.',
        tags: ['Geometry', 7],
        updatedAt: '2026-11-24T10:00:00.000Z',
        problem: { solution: 'Use $r = \\Delta/s$.', answer: '4', notes: '', difficulty: 6 },
        privateNote: 'must not leave the owner account',
      },
      owner: { id: 'u1', name: 'Jordan Lee', initials: 'JL' },
      sharedAt: '2026-11-24T11:00:00.000Z',
      canEdit: true,
    });

    expect(payload).toMatchObject({
      id: 'd1',
      name: 'Inradius',
      ownerId: 'u1',
      canEdit: true,
      sharedBy: { id: 'u1', name: 'Jordan Lee', initials: 'JL' },
      tags: ['Geometry', '7'],
      problem: { answer: '4', difficulty: 6 },
    });
    expect(payload).not.toHaveProperty('privateNote');
  });
});
