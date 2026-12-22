// V: last-active tracking. touchLastActive must only issue an update when the
// user's lastActiveAt is missing or older than the 5-minute window (throttled
// so the hot path stays cheap), and it must never reject the request — errors
// are swallowed.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const updateMany = vi.fn(async () => ({ count: 1 }));

vi.mock('../lib/db.js', () => ({
  default: { user: { updateMany: (...args) => updateMany(...args) } },
}));

import { touchLastActive } from '../middleware/auth.js';

beforeEach(() => {
  vi.clearAllMocks();
  updateMany.mockResolvedValue({ count: 1 });
});

describe('touchLastActive — throttled presence touch', () => {
  it('issues an update when lastActiveAt is null (never touched)', async () => {
    await touchLastActive('user-1');
    expect(updateMany).toHaveBeenCalledTimes(1);
    const [args] = updateMany.mock.calls[0];
    expect(args.where.id).toBe('user-1');
    expect(args.where.OR).toEqual([{ lastActiveAt: null }, { lastActiveAt: { lt: expect.any(Date) } }]);
    expect(args.data.lastActiveAt).toBeInstanceOf(Date);
  });

  it('skips the update when the session lookup shows a recent touch', async () => {
    await touchLastActive('user-1', new Date());
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('issues an update when the last touch is outside the window', async () => {
    await touchLastActive('user-1', new Date(Date.now() - 6 * 60 * 1000));
    expect(updateMany).toHaveBeenCalledTimes(1);
  });

  it('never throws — a failed update is swallowed', async () => {
    updateMany.mockRejectedValue(new Error('db down'));
    await expect(touchLastActive('user-1')).resolves.toBeUndefined();
  });
});
