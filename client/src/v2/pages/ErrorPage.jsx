import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useParams } from 'react-router-dom';
import api from '../../utils/api.js';
import { getApiErrorMessage } from '../../lib/apiError.js';
import { useAuth } from '../../utils/AuthContext.jsx';
import { reportError } from '../../lib/sentry.js';
import ErrorScreen from '../../components/ErrorScreen.jsx';
import './ErrorPage.css';
import './ErrorPage.support.css';

const CONFIG = {
  404: {
    code: '404',
    title: 'This page doesn’t exist',
    help: 'The link may be old, or the page was moved.',
    action: 'home',
  },
  403: {
    code: '',
    title: 'You don’t have access to this',
    help: 'Ask a Director in your workspace for access.',
    action: null,
  },
  429: {
    code: '',
    title: 'Too many requests',
    help: 'retry',
    action: null,
  },
  500: {
    code: '500',
    title: 'Something went wrong',
    help: 'Try again in a moment.',
    action: 'home',
  },
};

const TOPICS = ['Bug', 'Billing', 'Account', 'Other'];

export function SupportDialog({ open, onClose }) {
  const [topic, setTopic] = useState('Bug');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [tickets, setTickets] = useState([
    { id: 'demo-1', subject: 'Test-solve timer jumps ahead', when: 'Oct 28', status: 'Open' },
    { id: 'demo-2', subject: 'October invoice shows 25 seats', when: 'Oct 12', status: 'Answered' },
  ]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get('/support/tickets');
        const list = res.data?.tickets || res.data || [];
        if (!cancelled && Array.isArray(list) && list.length) {
          setTickets(
            list.slice(0, 8).map((t, i) => ({
              id: t.id || `t${i}`,
              subject: t.subject || t.title || 'Request',
              when: t.createdAt
                ? new Date(t.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
                : '',
              status: t.status || 'Open',
            }))
          );
        }
      } catch {
        /* keep demo */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  // A modal has to answer Escape, wherever it was opened from.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  if (!open) return null;

  const send = async () => {
    setError('');
    setOk('');
    if (!message.trim()) {
      setError('Please enter a message.');
      return;
    }
    setBusy(true);
    try {
      await api.post('/support/tickets', { topic, message: message.trim() });
      setOk('Sent — we’ll reply by email.');
      setMessage('');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not send right now.'));
    } finally {
      setBusy(false);
    }
  };

  // Portalled: the dialog is opened from the sidebar footer and from Settings,
  // and both live inside stacking contexts that page content paints over.
  return createPortal(
    <div
      className="v2-support-scrim"
      role="dialog"
      aria-modal="true"
      aria-label="Contact us"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div className="v2-support-dlg">
        <h3>Contact us</h3>
        <div className="v2-support-lab">Topic</div>
        <div className="v2-support-choices">
          {TOPICS.map((t) => (
            <button
              key={t}
              type="button"
              className={topic === t ? 'on' : ''}
              onClick={() => setTopic(t)}
            >
              {t}
            </button>
          ))}
        </div>
        <div className="v2-support-lab">Message</div>
        <textarea
          className="v2-support-ta"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="What happened?"
          aria-label="Support message"
        />
        {error ? <div className="v2-support-err">{error}</div> : null}
        {ok ? <div className="v2-support-ok">{ok}</div> : null}
        <div className="v2-support-compose">
          <button type="button" className="v2-support-attach">
            Attach screenshot
          </button>
          <button type="button" className="btn" disabled={busy} onClick={send}>
            {busy ? 'Sending…' : 'Send'}
          </button>
        </div>
        <div className="v2-support-reqs">
          <div className="v2-support-lab" style={{ marginTop: 0 }}>
            Your requests
          </div>
          {tickets.map((t) => (
            <div key={t.id} className="v2-support-req">
              <b>{t.subject}</b>
              <span className="when">{t.when}</span>
              <span className="st">{t.status}</span>
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body
  );
}

export default function ErrorPage({ type } = {}) {
  const params = useParams();
  const location = useLocation();
  const { user } = useAuth() || {};
  const raw = type ?? params.type ?? '404';
  const code = String(raw).replace(/^\//, '');
  const cfg = CONFIG[code] || CONFIG[404];
  const workspace = user?.organization?.name || 'Riverside Open';
  const [retryAfter, setRetryAfter] = useState(24);
  const help = code === '403' ? `Ask a Director in ${workspace} for access.` : cfg.help;

  useEffect(() => {
    if (code !== '429') return undefined;
    setRetryAfter(24);
    const id = setInterval(() => {
      setRetryAfter((n) => (n > 0 ? n - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, [code]);

  // A 500 route is an error surface, not a normal page: keep it on the same
  // reporting path as the render boundary. 404/403/429 are expected answers
  // and must not create Sentry noise.
  useEffect(() => {
    if (code !== '500') return;
    reportError(new Error('Route reached the 500 error surface'), {
      code,
      route: location.pathname,
    });
  }, [code, location.pathname]);

  return createPortal(
    <ErrorScreen
      code={code}
      label={cfg.code}
      title={cfg.title}
      help={help}
      retryAfter={retryAfter}
      home={
        cfg.action === 'home' ? (
          <Link className="ghost" to="/">
            Go home
          </Link>
        ) : null
      }
    />,
    document.body
  );
}
