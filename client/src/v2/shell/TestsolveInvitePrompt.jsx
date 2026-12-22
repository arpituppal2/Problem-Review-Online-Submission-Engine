import React, { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { X } from "lucide-react";
import api from "../../utils/api.js";
import "./testsolve-invite-prompt.css";

const DISMISSED_KEY = "prose.testsolve-invite-dismissed";

/* An invitation is not a live-critical signal: five minutes is fast enough for
   a popup, while a per-minute poll from every open tab was the single largest
   source of server requests. Hidden tabs make no request at all; returning to
   the tab or focusing the window refreshes immediately. */
const INVITE_REFRESH_MS = 5 * 60_000;

const readDismissed = () => {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(DISMISSED_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
};

const persistDismissed = (id) => {
  try {
    const next = [...new Set([...readDismissed(), String(id)])].slice(-50);
    window.localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
  } catch {
    /* Storage can be unavailable; the current mount still hides it. */
  }
};

export default function TestsolveInvitePrompt() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [invites, setInvites] = useState([]);
  const [dismissed, setDismissed] = useState(readDismissed);
  const [closed, setClosed] = useState([]);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      api
        .get("/testsolve/invitations")
        .then(({ data }) => {
          if (!cancelled) setInvites(Array.isArray(data) ? data : []);
        })
        .catch(() => {});
    };
    load();
    const timer = window.setInterval(load, INVITE_REFRESH_MS);
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", load);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", load);
    };
    /* Route changes only decide whether the prompt is shown; they do not need
       a fresh invitations request. */
  }, []);

  const invite = invites.find(
    (item) => !dismissed.includes(String(item.id)) && !closed.includes(String(item.id)),
  );
  if (!invite || /\/testsolve(?:\/|$)/.test(pathname)) return null;

  const close = () => setClosed((current) => [...current, String(invite.id)]);
  const open = () => {
    close();
    navigate(`/exams/${encodeURIComponent(invite.examId)}/testsolve`);
  };
  const dismiss = () => {
    persistDismissed(invite.id);
    close();
  };

  return (
    <aside
      className="v2-testsolve-prompt"
      role="status"
      aria-live="polite"
      aria-label="Test-solve invitation"
    >
      <button
        type="button"
        className="v2-testsolve-prompt__x"
        aria-label="Dismiss test-solve invitation"
        onClick={close}
      >
        <X size={14} strokeWidth={1.8} />
      </button>
      <div className="v2-testsolve-prompt__eyebrow">Test-solve invitation</div>
      <div className="v2-testsolve-prompt__title">{invite.examName || "Test-solve"}</div>
      <div className="v2-testsolve-prompt__meta">
        {invite.timeLimit || 60} min · Password <code>{invite.password || "ask the inviter"}</code>
      </div>
      <div className="v2-testsolve-prompt__actions">
        <button type="button" className="v2-testsolve-prompt__open" onClick={open}>
          Start test-solve
        </button>
        <button type="button" className="v2-testsolve-prompt__never" onClick={dismiss}>
          Don&apos;t show again
        </button>
      </div>
    </aside>
  );
}
