/*
  Archive tags — free-form labels stamped on a problem when it is archived
  (e.g. "LAMT 2026"). Unlike topics (subject classification) these are
  provenance: which competition, year, or event this item belongs to. Any
  team can invent their own; nothing in the system treats a tag value
  specially.

  Stored as a plain String[] replace-on-archive: re-archiving overwrites the
  previous set, unarchiving leaves history in place.
*/

const MAX_TAGS = 20;
const MAX_TAG_LENGTH = 60;

export const cleanArchiveTags = (input) => {
  const list = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(',')
      : [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const tag = String(raw ?? '').trim().replace(/\s+/g, ' ');
    if (!tag || tag.length > MAX_TAG_LENGTH) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
};

export default cleanArchiveTags;
