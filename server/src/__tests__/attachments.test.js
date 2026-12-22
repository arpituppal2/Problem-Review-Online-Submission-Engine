// Item attachment limits — pure unit tests (no DB).
//
// The base64 byte math is what decides whether a save is rejected, and it is
// easy to get wrong in the padding case (1- and 2-byte payloads). A regression
// here either waves through oversized uploads or blocks legitimate small ones.

import { describe, it, expect } from 'vitest';
import {
  attachmentSizes,
  payloadAttachments,
  attachmentQuotaBytes,
  MAX_ATTACHMENT_BYTES,
  DEFAULT_ATTACHMENT_QUOTA_MB,
  ATTACHMENT_QUOTA_SETTING,
} from '../lib/attachments.js';

const dataUrl = (bytes) => `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`;

describe('attachmentSizes', () => {
  it('reports the real byte length of an inlined attachment', () => {
    const payload = Buffer.alloc(1000, 7);
    expect(attachmentSizes(`![x]( ${dataUrl(payload)})`)).toEqual([1000]);
  });

  it('is exact for payloads that need base64 padding', () => {
    // 1 and 2 bytes are the two padding cases; 3 is the unpadded minimum.
    expect(attachmentSizes(dataUrl(Buffer.from([1])))).toEqual([1]);
    expect(attachmentSizes(dataUrl(Buffer.from([1, 2])))).toEqual([2]);
    expect(attachmentSizes(dataUrl(Buffer.from([1, 2, 3])))).toEqual([3]);
  });

  it('finds every attachment in one block', () => {
    const block = `a ${dataUrl(Buffer.alloc(10))} b ${dataUrl(Buffer.alloc(20))}`;
    expect(attachmentSizes(block)).toEqual([10, 20]);
  });

  it('returns nothing for plain LaTeX', () => {
    expect(attachmentSizes('\\frac{1}{2} + \\sqrt{3}')).toEqual([]);
    expect(attachmentSizes('')).toEqual([]);
    expect(attachmentSizes(null)).toEqual([]);
  });

  it('ignores a data URL that is not base64', () => {
    expect(attachmentSizes('data:image/svg+xml,<svg/>')).toEqual([]);
  });
});

describe('payloadAttachments', () => {
  it('collects across every field an item carries', () => {
    const sizes = payloadAttachments([
      `q ${dataUrl(Buffer.alloc(5))}`,
      '',
      `s ${dataUrl(Buffer.alloc(8))}`,
      undefined,
    ]);
    expect(sizes).toEqual([5, 8]);
  });

  it('treats a non-array as no attachments', () => {
    expect(payloadAttachments(undefined)).toEqual([]);
  });
});

describe('attachmentQuotaBytes', () => {
  it('falls back to the default when the workspace has not chosen one', () => {
    expect(attachmentQuotaBytes({ settings: {} })).toBe(DEFAULT_ATTACHMENT_QUOTA_MB * 1024 * 1024);
    expect(attachmentQuotaBytes(null)).toBe(DEFAULT_ATTACHMENT_QUOTA_MB * 1024 * 1024);
  });

  it('honours the workspace setting', () => {
    const organization = { settings: { [ATTACHMENT_QUOTA_SETTING]: 12 } };
    expect(attachmentQuotaBytes(organization)).toBe(12 * 1024 * 1024);
  });

  it('ignores a value that would disable the limit', () => {
    for (const bad of [0, -5, 'lots', NaN]) {
      const organization = { settings: { [ATTACHMENT_QUOTA_SETTING]: bad } };
      expect(attachmentQuotaBytes(organization)).toBe(DEFAULT_ATTACHMENT_QUOTA_MB * 1024 * 1024);
    }
  });
});

describe('the per-file cap', () => {
  it('is 2MB', () => {
    expect(MAX_ATTACHMENT_BYTES).toBe(2 * 1024 * 1024);
  });
});
