/**
 * Phase 1 — typed memory and Scout settings.
 *
 * Memory is what the member stated about themselves or their workspace, one
 * row per `kind+key` per account. It is not a transcript and not a summary: a
 * note that came from a problem, a review or another person is out of scope by
 * construction. Scout saves durable preferences and facts from chat through
 * save_memory, and the member can add, edit or remove notes in Settings.
 *
 * Settings live in `User.preferences.scout` beside the existing switches —
 * no new table. Read and written together so a partial update cannot drop a
 * field it did not mention.
 */

export const SCOUT_MEMORY_KINDS = Object.freeze(['about', 'instruction', 'workspace', 'format']);
export const SCOUT_RETENTION_DAYS = Object.freeze([7, 30, 90]);

export const MEMORY_KIND_LABELS = Object.freeze({
  about: 'About',
  instruction: 'Preference',
  workspace: 'Workspace',
  format: 'Format',
});

const NEGATED_PREFERENCE_RE =
  /\b(?:dislike|dislikes|disliked|avoid|avoids|avoided|hate|hates|do not|don['’]t|does not|doesn['’]t|never|prefer not|rather not|not like|not a fan)\b/i;

/** True when a note states a prohibition or dislike rather than a preference for the thing itself. */
export const isNegatedPreference = (value = '') => NEGATED_PREFERENCE_RE.test(String(value || ''));

/** Dislikes and avoid-rules belong under preference/instruction, never as a FORMAT preference. */
export const normalizeMemoryKind = (kind, value = '') => {
  const cleanKind = String(kind || '').trim();
  if (cleanKind === 'format' && isNegatedPreference(value)) return 'instruction';
  return cleanKind;
};

const MEMORY_KEY_ACRONYMS = Object.freeze({
  nt: 'NT', elo: 'Elo', latex: 'LaTeX', tex: 'TeX', aops: 'AoPS',
  url: 'URL', pdf: 'PDF', gcd: 'GCD', lcm: 'LCM',
});
const MEMORY_KEY_WORDS = Object.freeze({ geom: 'geometry', geo: 'geometry' });

/** Turn a raw snake_case memory key into a short readable label for traces. */
export const humanizeMemoryKey = (key = '') => {
  const raw = String(key || '').trim();
  if (!raw) return '';
  const words = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  if (!words.length) return '';
  return words
    .map((word, index) => {
      const lower = word.toLowerCase();
      if (MEMORY_KEY_ACRONYMS[lower]) return MEMORY_KEY_ACRONYMS[lower];
      if (MEMORY_KEY_WORDS[lower]) return MEMORY_KEY_WORDS[lower];
      return index === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
    })
    .join(' ');
};

export class ScoutMemoryError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = 'ScoutMemoryError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const MEMORY_VALUE_MAX = 400;

export const shapeMemory = (row) => ({
  id: row.id,
  kind: row.kind,
  key: row.key,
  value: row.value,
  source: row.source,
  confidence: row.confidence,
  pinned: row.pinned,
  organizationId: row.organizationId || null,
  createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
  lastUsedAt: row.lastUsedAt ? new Date(row.lastUsedAt).toISOString() : null,
});

export const listMemories = async (db, { userId, organizationId }) => {
  if (!userId) {
    throw new ScoutMemoryError(400, 'USER_REQUIRED', 'A signed-in account is required.');
  }
  const rows = await db.scoutMemory.findMany({
    where: { userId, OR: [{ organizationId }, { organizationId: null }] },
    orderBy: [{ pinned: 'desc' }, { lastUsedAt: 'desc' }, { createdAt: 'desc' }],
  });
  return { memories: rows.map(shapeMemory) };
};

/** Format saved notes for the prompt; every saved note is included. */
export const memoryPromptLines = (memories = []) =>
  (Array.isArray(memories) ? memories : [])
    .map((row) => {
      const kind = MEMORY_KIND_LABELS[row?.kind] || String(row?.kind || 'about');
      const value = String(row?.value || '').replace(/\s+/g, ' ').trim().slice(0, MEMORY_VALUE_MAX);
      return value ? `${kind}: ${value}` : '';
    })
    .filter(Boolean);

export const upsertMemory = async (
  db,
  { userId, organizationId = null, kind, key, value, source = 'user', confidence = 1, pinned = false }
) => {
  if (!userId) throw new ScoutMemoryError(400, 'USER_REQUIRED', 'A signed-in account is required.');
  const cleanKind = String(kind || '').trim();
  if (!SCOUT_MEMORY_KINDS.includes(cleanKind)) {
    throw new ScoutMemoryError(400, 'INVALID_MEMORY_KIND', 'That is not a kind of note Scout keeps.');
  }
  const cleanKey = String(key || '').trim().slice(0, 80);
  const cleanValue = String(value || '').replace(/\s+/g, ' ').trim().slice(0, MEMORY_VALUE_MAX);
  if (!cleanKey) throw new ScoutMemoryError(400, 'INVALID_MEMORY_KEY', 'A note needs a name.');
  if (!cleanValue) throw new ScoutMemoryError(400, 'INVALID_MEMORY_VALUE', 'A note needs a value.');

  const resolvedKind = normalizeMemoryKind(cleanKind, cleanValue);
  const existing = await db.scoutMemory.findUnique({
    where: { userId_kind_key: { userId, kind: resolvedKind, key: cleanKey } },
  });
  let legacy = null;
  if (!existing && resolvedKind !== cleanKind) {
    legacy = await db.scoutMemory.findUnique({
      where: { userId_kind_key: { userId, kind: cleanKind, key: cleanKey } },
    });
  }
  if (existing) {
    if (legacy && legacy.id !== existing.id) {
      await db.scoutMemory.delete?.({ where: { id: legacy.id } });
    }
    return db.scoutMemory.update({
      where: { id: existing.id },
      data: {
        value: cleanValue,
        organizationId: organizationId || existing.organizationId,
        source,
        confidence,
        pinned,
        lastUsedAt: new Date(),
      },
    });
  }
  if (legacy) {
    return db.scoutMemory.update({
      where: { id: legacy.id },
      data: {
        kind: resolvedKind,
        value: cleanValue,
        organizationId: organizationId || legacy.organizationId,
        source,
        confidence,
        pinned,
        lastUsedAt: new Date(),
      },
    });
  }

  return db.scoutMemory.create({
    data: {
      userId,
      organizationId: organizationId || null,
      kind: resolvedKind,
      key: cleanKey,
      value: cleanValue,
      source,
      confidence,
      pinned,
      lastUsedAt: new Date(),
    },
  });
};

export const patchMemory = async (db, { id, userId, value, pinned }) => {
  if (!id || !userId) return null;
  const row = await db.scoutMemory.findFirst({ where: { id: String(id), userId } });
  if (!row) return null;
  const data = {};
  if (value !== undefined) {
    const clean = String(value || '').replace(/\s+/g, ' ').trim().slice(0, MEMORY_VALUE_MAX);
    if (!clean) throw new ScoutMemoryError(400, 'INVALID_MEMORY_VALUE', 'A note needs a value.');
    data.value = clean;
  }
  if (pinned !== undefined) data.pinned = Boolean(pinned);
  if (data.value !== undefined && row.kind === 'format' && isNegatedPreference(data.value)) {
    data.kind = 'instruction';
  }
  if (!Object.keys(data).length) return row;
  if (data.kind === 'instruction' && row.kind === 'format') {
    const existing = await db.scoutMemory.findUnique?.({
      where: { userId_kind_key: { userId, kind: 'instruction', key: row.key } },
    });
    if (existing && existing.id !== row.id) {
      const merged = await db.scoutMemory.update({
        where: { id: existing.id },
        data: {
          value: data.value ?? row.value,
          ...(data.pinned !== undefined ? { pinned: data.pinned } : {}),
        },
      });
      await db.scoutMemory.delete?.({ where: { id: row.id } });
      return merged;
    }
  }
  return db.scoutMemory.update({ where: { id: row.id }, data });
};

export const deleteMemory = async (db, { id, userId }) => {
  if (!id || !userId) return false;
  const row = await db.scoutMemory.findFirst({ where: { id: String(id), userId } });
  if (!row) return false;
  await db.scoutMemory.delete({ where: { id: row.id } });
  return true;
};

export const touchMemories = async (db, ids) => {
  const list = (Array.isArray(ids) ? ids : []).filter(Boolean);
  if (!list.length) return;
  await db.scoutMemory.updateMany({
    where: { id: { in: list } },
    data: { lastUsedAt: new Date() },
  });
};

/* ── settings ─────────────────────────────────────────────────────────────── */

export const DEFAULT_SCOUT_SETTINGS = Object.freeze({
  instructions: '',
  memoryEnabled: true,
  retentionDays: 30,
});

export const INSTRUCTIONS_MAX = 2000;

export const readScoutSettings = (preferences) => {
  const source =
    preferences && typeof preferences === 'object' && preferences.scout &&
    typeof preferences.scout === 'object' && !Array.isArray(preferences.scout)
      ? preferences.scout
      : {};
  return {
    instructions:
      typeof source.instructions === 'string'
        ? source.instructions.slice(0, INSTRUCTIONS_MAX)
        : DEFAULT_SCOUT_SETTINGS.instructions,
    memoryEnabled:
      typeof source.memoryEnabled === 'boolean'
        ? source.memoryEnabled
        : DEFAULT_SCOUT_SETTINGS.memoryEnabled,
    retentionDays: SCOUT_RETENTION_DAYS.includes(source.retentionDays)
      ? source.retentionDays
      : DEFAULT_SCOUT_SETTINGS.retentionDays,
  };
};

export const validateScoutSettings = (body) => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, code: 'INVALID_SETTINGS', message: 'Send an object of settings.' };
  }
  const patch = {};
  if (body.instructions !== undefined) {
    if (typeof body.instructions !== 'string') {
      return { ok: false, code: 'INVALID_SETTINGS', message: 'Instructions must be text.' };
    }
    if (body.instructions.length > INSTRUCTIONS_MAX) {
      return {
        ok: false,
        code: 'INSTRUCTIONS_TOO_LONG',
        message: `Custom instructions are limited to ${INSTRUCTIONS_MAX.toLocaleString('en-US')} characters.`,
      };
    }
    patch.instructions = body.instructions.replace(/\r\n?/g, '\n').trim();
  }
  if (body.memoryEnabled !== undefined) {
    if (typeof body.memoryEnabled !== 'boolean') {
      return { ok: false, code: 'INVALID_SETTINGS', message: 'memoryEnabled must be true or false.' };
    }
    patch.memoryEnabled = body.memoryEnabled;
  }
  if (body.retentionDays !== undefined) {
    if (!SCOUT_RETENTION_DAYS.includes(Number(body.retentionDays))) {
      return {
        ok: false,
        code: 'INVALID_RETENTION',
        message: `Retention must be one of ${SCOUT_RETENTION_DAYS.join(', ')} days.`,
      };
    }
    patch.retentionDays = Number(body.retentionDays);
  }
  if (body.responseStyle !== undefined) {
    return {
      ok: false,
      code: 'REPLY_STYLE_FIXED',
      message: 'Scout always answers concisely; there is no reply style to set.',
    };
  }
  if (body.pageContext !== undefined) {
    return {
      ok: false,
      code: 'PAGE_CONTEXT_FIXED',
      message: 'Page context is always on and cannot be turned off.',
    };
  }
  if (!Object.keys(patch).length) {
    return { ok: false, code: 'INVALID_SETTINGS', message: 'Nothing to change.' };
  }
  return { ok: true, value: patch };
};

export const writeScoutSettings = (preferences, patch) => {
  const base =
    preferences && typeof preferences === 'object' && !Array.isArray(preferences)
      ? preferences
      : {};
  return {
    ...base,
    scout: { ...readScoutSettings(base), ...patch },
  };
};
