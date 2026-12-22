// The revision contract keeps contentHash server-side. Revision ids are
// immutable, so a short stable label can be shown without publishing a digest
// over hidden answer/solution content.
export function shortRevisionHash(revision) {
  const id = String(revision?.id || '').trim();
  if (!id) return '';
  let hash = 2166136261;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0').slice(0, 7);
}
