import { describe, expect, it } from 'vitest';
import { normalizeScoutAttachments, SCOUT_ATTACHMENTS_MAX } from '../lib/scoutAttachments.js';

const png = (extra = '') => `data:image/png;base64,iVBORw0KGgo${extra}`;

describe('Scout image attachments', () => {
  it('accepts PNG, JPEG and WebP data URLs and keeps a safe shape', () => {
    const result = normalizeScoutAttachments([
      { name: 'whiteboard.png', type: 'image/png', dataUrl: png('AAA=') },
      { name: 'photo.jpg', type: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,/9j/4AAQ' },
    ]);
    expect(result.ok).toBe(true);
    expect(result.attachments).toHaveLength(2);
    expect(result.attachments[0]).toMatchObject({ name: 'whiteboard.png', type: 'image/png' });
    expect(result.attachments.every((item) => item.dataUrl.startsWith('data:image/'))).toBe(true);
  });

  it('rejects other types, too many images and oversized images', () => {
    expect(normalizeScoutAttachments([{ dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' }]).ok).toBe(false);
    expect(normalizeScoutAttachments([{ dataUrl: 'javascript:alert(1)' }]).ok).toBe(false);
    expect(normalizeScoutAttachments(Array.from({ length: SCOUT_ATTACHMENTS_MAX + 1 }, () => ({ dataUrl: png('AAA=') }))).ok).toBe(false);
    const huge = `data:image/png;base64,${'A'.repeat(3 * 1024 * 1024)}`;
    expect(normalizeScoutAttachments([{ dataUrl: huge }]).ok).toBe(false);
  });

  it('treats no attachments as an empty list', () => {
    expect(normalizeScoutAttachments(undefined)).toEqual({ ok: true, attachments: [] });
  });
});
