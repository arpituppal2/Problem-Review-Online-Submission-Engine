import { describe, it, expect, vi } from 'vitest';

vi.mock('../lib/db.js', () => ({ default: {}, privilegedDb: {}, rlsClient: null }));

import { runRequestInRlsContext } from '../lib/rls.js';
import { splitMessageAttachment, withMessageReactions } from '../routes/discussions/shared.js';

describe('team chat security helpers', () => {
  it('releases the request RLS context before the stream closes', async () => {
    const listeners = new Map();
    const req = {};
    const res = {
      headersSent: false,
      once(event, handler) {
        listeners.set(event, handler);
      },
      removeListener(event) {
        listeners.delete(event);
      },
    };
    let nextCalled = false;
    const pending = runRequestInRlsContext('supabase-user-id', req, res, () => {
      nextCalled = true;
    });
    expect(nextCalled).toBe(true);
    expect(typeof req.releaseRlsContext).toBe('function');
    expect(listeners.has('finish')).toBe(true);
    expect(listeners.has('close')).toBe(true);

    req.releaseRlsContext();
    await expect(pending).resolves.toBeUndefined();
    expect(req.releaseRlsContext).toBeUndefined();
    expect(listeners.size).toBe(0);

    // Releasing twice is harmless.
    expect(() => req.releaseRlsContext?.()).not.toThrow();
  });

  it('keeps DM reactions separate from the public attachment object', () => {
    const stored = withMessageReactions(
      { key: 'discussions/org/file.png', name: 'file.png', size: 12, kind: 'image/png' },
      [{ userId: 'user-1', reaction: '👍' }]
    );
    expect(stored).toHaveProperty('__proseReactions');
    expect(splitMessageAttachment(stored)).toEqual({
      attachment: { key: 'discussions/org/file.png', name: 'file.png', size: 12, kind: 'image/png' },
      reactions: [{ userId: 'user-1', reaction: '👍' }],
    });
  });

  it('drops malformed stored reactions and clears storage when the last reaction is removed', () => {
    expect(
      splitMessageAttachment({
        key: 'file.png',
        __proseReactions: [{ userId: 'user-1', reaction: '👍' }, { userId: 2, reaction: null }, null],
      })
    ).toEqual({
      attachment: { key: 'file.png' },
      reactions: [{ userId: 'user-1', reaction: '👍' }],
    });
    expect(withMessageReactions({ key: 'file.png' }, [])).toEqual({ key: 'file.png' });
    expect(withMessageReactions(null, [])).toBeNull();
  });
});
