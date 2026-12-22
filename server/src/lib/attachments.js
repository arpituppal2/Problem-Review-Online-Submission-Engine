// Item attachments are inlined into the item's LaTeX as base64 `data:` URLs
// (see handleAttachFile in the client's WriteProblem) — there is no attachment
// bucket and no separate upload endpoint, so the payload itself is the only
// place a size ceiling can be enforced. Both routes that accept LaTeX call in
// here before they write.
//
// The per-file cap is the security-relevant one: it stops a single save from
// shipping a 200MB body through the API. The workspace quota is a product
// limit on top of it.
import prisma from './db.js';
import { readEncrypted } from './security.js';

export const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;
export const DEFAULT_ATTACHMENT_QUOTA_MB = 250;
export const ATTACHMENT_QUOTA_SETTING = 'attachmentQuotaMb';

const DATA_URL_RE = /data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=]+)/gi;

// 4 base64 chars carry 3 bytes; a trailing '=' is padding, not data.
const base64Bytes = (b64) => {
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - padding;
};

/** Sizes, in bytes, of every attachment inlined in one block of markdown/LaTeX. */
export const attachmentSizes = (text) => {
  if (typeof text !== 'string' || !text.includes(';base64,')) return [];
  return [...text.matchAll(DATA_URL_RE)].map((match) => base64Bytes(match[1]));
};

/** Every inlined attachment across the fields an item can carry them in. */
export const payloadAttachments = (fields) =>
  (Array.isArray(fields) ? fields : []).flatMap((field) => attachmentSizes(field));

export const attachmentQuotaBytes = (organization) => {
  const mb = Number(organization?.settings?.[ATTACHMENT_QUOTA_SETTING]);
  const safeMb = Number.isFinite(mb) && mb > 0 ? mb : DEFAULT_ATTACHMENT_QUOTA_MB;
  return safeMb * 1024 * 1024;
};

/**
 * Bytes this workspace already holds, summed by Postgres so no item text
 * crosses into Node. Only attachment-bearing rows are read.
 *
 * `excludeProblemId` drops the item being edited: its own bytes are already in
 * the total, and counting them again would make re-saving an attachment fail
 * once the workspace is near its quota.
 */
export const organizationAttachmentBytes = async (organizationId, excludeProblemId = null) => {
  if (!organizationId) return 0;
  // Attachment payloads can live in ciphertext columns when field encryption
  // is on, so decrypt candidate rows before measuring their embedded base64.
  // The query narrows to attachment-bearing or encrypted rows only.
  const rows = await prisma.problem.findMany({
    where: {
      organizationId,
      ...(excludeProblemId ? { id: { not: excludeProblemId } } : {}),
      OR: [
        { latex: { contains: 'base64,' } },
        { solution: { contains: 'base64,' } },
        { latexCiphertext: { not: null } },
        { solutionCiphertext: { not: null } },
      ],
    },
    select: {
      id: true,
      latex: true,
      latexCiphertext: true,
      solution: true,
      solutionCiphertext: true,
    },
  });
  let total = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const latex = readEncrypted(row, 'latex', 'latexCiphertext', '');
    const solution = readEncrypted(row, 'solution', 'solutionCiphertext', '');
    for (const bytes of payloadAttachments([latex, solution])) total += bytes;
  }
  return total;
};

const mb = (bytes) => Math.max(0, Math.round(bytes / (1024 * 1024)));

/**
 * Returns an error descriptor when a save breaks the per-file cap or would push
 * the workspace past its quota, or null when the payload is fine.
 *
 * The workspace total is only queried when the payload actually carries an
 * attachment, so ordinary edits — the overwhelming majority — pay nothing.
 */
export const checkAttachmentLimits = async (organization, fields, { excludeProblemId = null } = {}) => {
  const sizes = payloadAttachments(fields);
  if (!sizes.length) return null;

  if (sizes.some((bytes) => bytes > MAX_ATTACHMENT_BYTES)) {
    return {
      status: 413,
      code: 'ATTACHMENT_TOO_LARGE',
      message: `Each attachment must be ${mb(MAX_ATTACHMENT_BYTES)}MB or smaller.`,
    };
  }

  const quota = attachmentQuotaBytes(organization);
  const used = await organizationAttachmentBytes(organization.id, excludeProblemId);
  const incoming = sizes.reduce((sum, bytes) => sum + bytes, 0);
  if (used + incoming > quota) {
    return {
      status: 413,
      code: 'STORAGE_QUOTA_EXCEEDED',
      message: `This workspace has ${mb(quota - used)}MB of attachment storage left of its ${mb(quota)}MB. Remove an attachment or raise the limit in Settings → Plan.`,
    };
  }

  return null;
};
