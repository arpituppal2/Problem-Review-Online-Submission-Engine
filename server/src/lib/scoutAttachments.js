/**
 * Scout image attachments.
 *
 * Only PNG, JPEG and WebP data URLs are accepted, at most four per turn and
 * 2 MB each. The validator is server-side: the browser preview is convenience,
 * never the permission. The returned objects are the only shape that reaches
 * the model or the stored user trace.
 */

export const SCOUT_ATTACHMENTS_MAX = 4;
export const SCOUT_IMAGE_BYTES = 2 * 1024 * 1024;

const TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const DATA_URL_RE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/;

const cleanName = (value, type) => {
  const text = String(value || '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (text) return text;
  return type === 'image/png' ? 'image.png' : type === 'image/webp' ? 'image.webp' : 'image.jpg';
};

export function normalizeScoutAttachments(raw) {
  if (raw === undefined || raw === null) return { ok: true, attachments: [] };
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'Attachments must be a list of images.' };
  }
  if (raw.length > SCOUT_ATTACHMENTS_MAX) {
    return { ok: false, error: `Attach at most ${SCOUT_ATTACHMENTS_MAX} images.` };
  }
  const attachments = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      return { ok: false, error: 'That attachment is not an image.' };
    }
    const match = String(item.dataUrl || '').trim().match(DATA_URL_RE);
    if (!match) {
      return { ok: false, error: 'Attach PNG, JPEG or WebP images only.' };
    }
    const type = match[1].toLowerCase();
    if (!TYPES.has(type)) {
      return { ok: false, error: 'Attach PNG, JPEG or WebP images only.' };
    }
    const base64 = match[2].replace(/\s+/g, '');
    const bytes = Math.floor((base64.length * 3) / 4);
    if (bytes > SCOUT_IMAGE_BYTES) {
      return { ok: false, error: 'Each image must be 2 MB or smaller.' };
    }
    attachments.push({
      id: String(item.id || `img-${attachments.length + 1}`).slice(0, 40),
      name: cleanName(item.name, type),
      type,
      size: bytes,
      dataUrl: `data:${type};base64,${base64}`,
    });
  }
  return { ok: true, attachments };
}

export default normalizeScoutAttachments;
