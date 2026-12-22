// Old Scout builds could save raw ideation JSON as the reply when the idea
// model returned invalid escapes. Repair those rows on read and write so saved
// chats never show raw JSON, mangled math or a stale collision-check row.
// Keep this detector and notice in sync with client/src/v2/scout/legacyScoutReply.js.
export const LEGACY_SCOUT_REPLY_NOTICE =
  'This saved reply came from an older Scout bug. Scout wrongly treated the message as a problem-idea request and returned malformed text. The broken reply is hidden; use Retry to send it again.';

const FENCED_CODE_RE = /```[\s\S]*?```/g;
const RAW_IDEATION_RE = /\{\s*"(?:ideas|candidates)"\s*:\s*\[/;
const RAW_IDEATION_START_RE = /^\s*(?:\*\*[^*\n]{1,80}\*\*\s*)?\{\s*"(?:ideas|candidates)"\s*:\s*\[/;
const LEGACY_FORMATTER_RE = /\*\*(?:What is new|Key mechanism|Collision check):\*\*/;

export function repairLegacyScoutReply(content) {
  const text = typeof content === 'string' ? content : '';
  if (!text) return null;
  const prose = text.replace(FENCED_CODE_RE, ' ');
  if (!RAW_IDEATION_RE.test(text)) return null;
  if (!RAW_IDEATION_START_RE.test(prose) && !LEGACY_FORMATTER_RE.test(prose)) return null;
  return { content: LEGACY_SCOUT_REPLY_NOTICE, repaired: true };
}

export function cleanLegacyScoutTrace(trace) {
  if (!trace || typeof trace !== 'object') return trace;
  const { timeline: _timeline, sources: _sources, ...rest } = trace;
  return rest;
}

export function normalizeLegacyScoutMessage(message) {
  if (!message || typeof message !== 'object' || message.role !== 'assistant') return message;
  const repaired = repairLegacyScoutReply(message.content);
  if (!repaired) return message;
  return {
    ...message,
    content: repaired.content,
    trace: cleanLegacyScoutTrace(message.trace && typeof message.trace === 'object' ? message.trace : {}),
  };
}
