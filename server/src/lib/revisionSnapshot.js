import crypto from 'node:crypto';
import { decryptValue } from './security.js';

// See docs/v2/REVISION-CONTRACT.md. The snapshot stores the content fields in
// exactly the representation the Problem row uses: ciphertext when available,
// legacy plaintext otherwise. It never stores both.
export const REVISION_CONTENT_FIELDS = ['latex', 'solution', 'answer', 'notes', 'sourceNotes'];
export const REVISION_META_FIELDS = ['topics', 'difficulty', 'subtasks', 'examType'];

const contentValue = (record, field) => {
  const cipher = record?.[`${field}Ciphertext`];
  if (cipher) return cipher;
  return record?.[field] ?? '';
};

export const buildRevisionSnapshot = (record) => {
  const snapshot = {};
  for (const field of REVISION_CONTENT_FIELDS) snapshot[field] = contentValue(record, field);
  for (const field of REVISION_META_FIELDS) snapshot[field] = record?.[field] ?? null;
  return snapshot;
};

const normalize = (value) => String(value ?? '').replace(/\r\n/g, '\n').trim();

const canonicalContent = (snapshot) => {
  const content = {};
  for (const field of REVISION_CONTENT_FIELDS) {
    content[field] = normalize(decryptValue(snapshot?.[field], snapshot?.[field] ?? ''));
  }
  content.topics = Array.isArray(snapshot?.topics)
    ? [...snapshot.topics].map((topic) => String(topic)).sort()
    : [];
  content.difficulty = snapshot?.difficulty == null ? null : String(snapshot.difficulty);
  content.subtasks = snapshot?.subtasks ?? null;
  content.examType = snapshot?.examType ?? null;
  return JSON.stringify(content);
};

// Keyed so the hash cannot be used to confirm content equality without the
// server key. It is an integrity/equality aid, never a signature.
const hashKey = () =>
  process.env.PROSE_FIELD_ENCRYPTION_KEY ||
  process.env.PROSE_SEARCH_INDEX_KEY ||
  'prose-development-revision-hash';

export const revisionContentHash = (snapshot) =>
  crypto.createHmac('sha256', hashKey()).update(canonicalContent(snapshot)).digest('hex');

// Read-side helper: decrypt a stored snapshot for diffing. Missing fields are
// returned as null so schema evolution never back-fills current content.
export const decryptRevisionSnapshot = (snapshot) => {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const out = {};
  for (const field of REVISION_CONTENT_FIELDS) {
    out[field] = snapshot[field] == null ? null : decryptValue(snapshot[field], '');
  }
  for (const field of REVISION_META_FIELDS) out[field] = snapshot[field] ?? null;
  return out;
};
