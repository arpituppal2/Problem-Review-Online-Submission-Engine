import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, Send, Sparkles } from 'lucide-react';
import api from '../../utils/api.js';
import {
  SCOUT_MESSAGE_LIMIT,
  SCOUT_MESSAGE_LIMIT_ERROR,
} from '../scout/scoutMessageLimit.js';

function generatedLabel(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

const safeInternalPath = (value) =>
  typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') ? value : null;

const GENERATING_NOTE = 'It may take several minutes to generate. This is expected.';

const readError = (error, fallback) =>
  error?.response?.data?.error?.message ||
  error?.response?.data?.message ||
  error?.message ||
  fallback;

/**
 * Scout Daily Brief on Home.
 *
 * A quiet, private card above the work queues. It never sends a notification
 * and only renders when the member enabled it in Settings → Scout. When no
 * fresh brief is waiting, the card says that generation may take several
 * minutes and offers Generate now. Members can also chat with the brief;
 * the server attaches the brief content for that chat, never the browser.
 */
export default function DailyBrief({ brief = null, enabled = false }) {
  const [currentBrief, setCurrentBrief] = useState(brief);
  const [expanded, setExpanded] = useState(() => new Set());
  const [dismissed, setDismissed] = useState(() => new Set());
  const [dismissingId, setDismissingId] = useState(null);
  const [dismissError, setDismissError] = useState('');
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState('');
  const [chatMessages, setChatMessages] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState('');
  const [chatThreadId, setChatThreadId] = useState(null);

  useEffect(() => {
    setCurrentBrief(brief);
  }, [brief]);

  const generateBrief = async () => {
    if (generating) return;
    setGenerateError('');
    setGenerating(true);
    try {
      const { data } = await api.post(
        '/user/daily-brief/regenerate',
        {},
        { timeout: 120000 },
      );
      if (!data?.brief) throw new Error('Missing brief');
      setCurrentBrief(data.brief);
      setExpanded(new Set());
      setDismissed(new Set());
    } catch (error) {
      setGenerateError(
        readError(error, 'Could not generate your Daily Brief. Try again.'),
      );
    } finally {
      setGenerating(false);
    }
  };

  const sendChat = async (event) => {
    event?.preventDefault?.();
    const message = chatInput.trim();
    if (!message || chatBusy) return;
    if (message.length > SCOUT_MESSAGE_LIMIT) {
      setChatError(SCOUT_MESSAGE_LIMIT_ERROR);
      return;
    }
    const localId = `${Date.now()}-${chatMessages.length}`;
    setChatError('');
    setChatInput('');
    setChatMessages((current) => [
      ...current,
      { id: `${localId}-u`, role: 'user', text: message },
    ]);
    setChatBusy(true);
    try {
      const payload = {
        message,
        context: { page: '/', dailyBrief: true },
        ...(chatThreadId ? { threadId: chatThreadId } : {}),
      };
      const { data } = await api.post('/ai/scout/turns', payload, { timeout: 120000 });
      const reply = String(data?.reply || '').trim() || 'Scout did not return a reply.';
      if (data?.threadId) setChatThreadId(data.threadId);
      setChatMessages((current) => [
        ...current,
        { id: `${localId}-a`, role: 'assistant', text: reply },
      ]);
    } catch (error) {
      if (error?.response?.status === 404) setChatThreadId(null);
      setChatError(readError(error, 'Scout could not answer. Try again.'));
      setChatInput((current) => (current ? current : message));
    } finally {
      setChatBusy(false);
    }
  };

  const hasBrief = Boolean(currentBrief && Array.isArray(currentBrief.sections));
  if (!hasBrief && !enabled) return null;

  const generateButton = (label) => (
    <button
      type="button"
      className="v2-brief__generate"
      disabled={generating}
      onClick={generateBrief}
    >
      <RefreshCw size={13} strokeWidth={1.9} aria-hidden="true" />
      {generating ? 'Generating…' : label}
    </button>
  );

  if (!hasBrief) {
    return (
      <section className="v2-brief v2-brief--empty" aria-labelledby="v2-brief-title">
        <div className="v2-brief__head">
          <span className="v2-brief__eyebrow">
            <Sparkles size={13} strokeWidth={1.8} aria-hidden="true" />
            Daily Brief
          </span>
          <h2 id="v2-brief-title" className="v2-brief__title">
            Your Daily Brief isn&apos;t ready yet
          </h2>
        </div>
        <p className="v2-brief__empty-copy" role="status">
          {generating
            ? `Scout is generating your Daily Brief. ${GENERATING_NOTE}`
            : `Scout prepares a private brief from your workspace work and problem checks. ${GENERATING_NOTE}`}
        </p>
        {generateError ? (
          <p className="v2-brief__error" role="alert">
            {generateError}
          </p>
        ) : null}
        <div className="v2-brief__foot">
          <span>Regenerated within every 24 hours. No notifications.</span>
          <div className="v2-brief__foot-actions">
            {generateButton('Generate now')}
            <Link to="/settings?section=Scout" className="v2-brief__customize">
              Customize your brief
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const sections = currentBrief.sections
    .map((section) => ({
      ...section,
      items: (Array.isArray(section?.items) ? section.items : []).filter((item) => {
        const key = item?.findingId || item?.id;
        return !key || !dismissed.has(key);
      }),
    }))
    .filter((section) => section.items.length > 0);

  const generated = generatedLabel(currentBrief.generatedAt);

  const toggleExpanded = (key) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const dismissFinding = async (findingId) => {
    if (!findingId || dismissingId) return;
    setDismissError('');
    setDismissingId(findingId);
    try {
      await api.post(`/user/scout-findings/${encodeURIComponent(findingId)}/dismiss`);
      setDismissed((current) => new Set(current).add(findingId));
    } catch {
      setDismissError('Could not dismiss this finding. Try again.');
    } finally {
      setDismissingId(null);
    }
  };

  return (
    <section className="v2-brief" aria-labelledby="v2-brief-title">
      <div className="v2-brief__head">
        <span className="v2-brief__eyebrow">
          <Sparkles size={13} strokeWidth={1.8} aria-hidden="true" />
          Daily Brief
        </span>
        <h2 id="v2-brief-title" className="v2-brief__title">
          {currentBrief.greeting || "Here's what today has in store"}
        </h2>
      </div>
      <div className="v2-brief__sections">
        {sections.length ? (
          sections.map((section) => {
            const sectionId = `v2-brief-${section.id || 'section'}`;
            return (
              <section
                key={section.id || section.label}
                className="v2-brief__section"
                aria-labelledby={sectionId}
              >
                <h3 id={sectionId} className="v2-brief__label">
                  {section.label}
                </h3>
                <ul className="v2-brief__list">
                  {section.items.map((item, index) => {
                    const key = item.id || `${section.id}-${index}`;
                    const to = safeInternalPath(item.to);
                    if (item.findingId) {
                      const findingKey = item.findingId;
                      const isExpanded = expanded.has(findingKey);
                      return (
                        <li key={key} className="v2-brief__item v2-brief__item--finding">
                          <div className="v2-brief__finding">
                            <div className="v2-brief__finding-main">
                              <span className="v2-brief__item-title">{item.title}</span>
                              {item.detail ? (
                                <span className="v2-brief__item-detail">{item.detail}</span>
                              ) : null}
                              {isExpanded && item.more ? (
                                <p className="v2-brief__finding-more">{item.more}</p>
                              ) : null}
                            </div>
                            <div className="v2-brief__finding-actions">
                              {item.more ? (
                                <button
                                  type="button"
                                  className="v2-brief__action"
                                  aria-expanded={isExpanded}
                                  onClick={() => toggleExpanded(findingKey)}
                                >
                                  {isExpanded ? 'Show less' : 'Explain more'}
                                </button>
                              ) : null}
                              {to ? (
                                <Link className="v2-brief__action" to={to}>
                                  Go to problem
                                </Link>
                              ) : null}
                              <button
                                type="button"
                                className="v2-brief__action v2-brief__action--quiet"
                                disabled={dismissingId === findingKey}
                                onClick={() => dismissFinding(findingKey)}
                              >
                                {dismissingId === findingKey ? 'Dismissing…' : 'Dismiss'}
                              </button>
                            </div>
                          </div>
                        </li>
                      );
                    }
                    const body = (
                      <>
                        <span className="v2-brief__item-title">{item.title}</span>
                        {item.detail ? (
                          <span className="v2-brief__item-detail">{item.detail}</span>
                        ) : null}
                      </>
                    );
                    return (
                      <li key={key} className="v2-brief__item">
                        {to ? (
                          <Link className="v2-brief__link" to={to}>
                            {body}
                          </Link>
                        ) : (
                          <div className="v2-brief__static">{body}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })
        ) : (
          <p className="v2-brief__item-detail">No items in your brief right now.</p>
        )}
        {dismissError ? (
          <p className="v2-brief__error" role="alert">
            {dismissError}
          </p>
        ) : null}
      </div>

      <div className="v2-brief__chat">
        <h3 className="v2-brief__label">Chat with your brief</h3>
        {chatMessages.length ? (
          <div className="v2-brief__chat-log" role="log" aria-label="Daily Brief chat">
            {chatMessages.map((message) => (
              <div
                key={message.id}
                className={`v2-brief__msg v2-brief__msg--${message.role}`}
              >
                {message.text}
              </div>
            ))}
            {chatBusy ? (
              <div className="v2-brief__msg v2-brief__msg--assistant v2-brief__msg--pending">
                Thinking…
              </div>
            ) : null}
          </div>
        ) : null}
        <form className="v2-brief__chat-form" onSubmit={sendChat}>
          <label className="v2-sr-only" htmlFor="v2-brief-chat-input">
            Ask Scout about your brief
          </label>
          <input
            id="v2-brief-chat-input"
            className="v2-brief__chat-input"
            type="text"
            placeholder="Ask about your brief…"
            value={chatInput}
            maxLength={SCOUT_MESSAGE_LIMIT}
            disabled={chatBusy}
            onChange={(event) => setChatInput(event.target.value)}
          />
          <button
            type="submit"
            className="v2-brief__chat-send"
            disabled={chatBusy || !chatInput.trim()}
            aria-label="Send message"
          >
            <Send size={14} strokeWidth={1.9} aria-hidden="true" />
          </button>
        </form>
        {chatError ? (
          <p className="v2-brief__error" role="alert">
            {chatError}
          </p>
        ) : null}
      </div>

      <div className="v2-brief__foot">
        <span>
          {generated ? `Generated for you ${generated}. ` : ''}
          Regenerated within every 24 hours. No notifications.
        </span>
        <div className="v2-brief__foot-actions">
          {generateButton('Regenerate')}
          <Link to="/settings?section=Scout" className="v2-brief__customize">
            Customize your brief
          </Link>
        </div>
      </div>
      {generating ? (
        <p className="v2-brief__status" role="status">
          Generating your Daily Brief. {GENERATING_NOTE}
        </p>
      ) : null}
      {generateError ? (
        <p className="v2-brief__error" role="alert">
          {generateError}
        </p>
      ) : null}
    </section>
  );
}
