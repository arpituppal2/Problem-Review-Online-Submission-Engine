export const SCOUT_HISTORY_MAX_MESSAGES = 50;
export const SCOUT_HISTORY_RETENTION_DAYS = 30;

const cleanTurn = (turn) => {
  if (!turn || (turn.role !== 'user' && turn.role !== 'assistant')) return null;
  const text = typeof turn.content === 'string' ? turn.content : turn.text;
  if (typeof text !== 'string' || !text.trim()) return null;
  return { role: turn.role, content: text.slice(0, 1500) };
};

export const scoutHistoryMessages = (history, message, reply) => {
  const turns = (Array.isArray(history) ? history : [])
    .map(cleanTurn)
    .filter(Boolean)
    .slice(-(SCOUT_HISTORY_MAX_MESSAGES - 2));
  const next = [
    ...turns,
    ...(message ? [{ role: 'user', content: String(message).slice(0, 1500) }] : []),
    ...(reply ? [{ role: 'assistant', content: String(reply).slice(0, 1500) }] : []),
  ];
  return next.slice(-SCOUT_HISTORY_MAX_MESSAGES);
};

export const saveScoutTurn = async (
  db,
  { userId, organizationId, history = [], message = '', reply = '' }
) => {
  if (!userId || !organizationId) return null;
  const messages = scoutHistoryMessages(history, message, reply);
  return db.scoutConversation.upsert({
    where: { userId_organizationId: { userId, organizationId } },
    update: { messages },
    create: { userId, organizationId, messages },
  });
};

export const cleanupScoutConversations = async (
  db,
  { organizationId, now = new Date(), olderThanDays = SCOUT_HISTORY_RETENTION_DAYS } = {}
) => {
  if (!organizationId) throw new Error('scout cleanup requires an organizationId');
  const cutoff = new Date(now.getTime() - olderThanDays * 24 * 60 * 60 * 1000);
  const result = await db.scoutConversation.deleteMany({
    where: { organizationId, updatedAt: { lt: cutoff } },
  });
  return { organizationId, deleted: result?.count || 0, cutoff };
};
