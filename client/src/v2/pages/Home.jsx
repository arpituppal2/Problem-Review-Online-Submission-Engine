import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import UserLink from "../components/UserLink.jsx";
import {
  AlertCircle,
  ChevronRight,
  GripVertical,
  Layers,
  PenTool,
  Plus,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import api from "../../utils/api.js";
import KatexRenderer from "../../components/KatexRenderer.jsx";
import { previewStatement } from "../../lib/latexPreview.js";
import { normalizeDraftFiles } from "../lib/drafts.js";
import { captureRects, playRects } from "../lib/flipList.js";
import { formatRating } from "../domain/rating.js";
import { Skeleton, useDelayedLoading } from "../ui/Skeleton.jsx";
import { useGreeting } from "../lib/greeting.js";
import Header from "../shell/Header.jsx";
import DailyBrief from "../components/DailyBrief.jsx";
import {
  HOME_SECTIONS,
  defaultHomeSections,
  isDefaultOrder,
  loadHomeSections,
  moveHomeSection,
  reorderHomeSection,
  saveHomeSections,
} from "../lib/homeSections.js";
import "./Home.css";

/*
  Home — the router.

  One job: put the work that is waiting on this person in front of them, and
  get out of the way. There is no widget canvas, no customization mode and no
  second navigation surface. The work queues, one primary action, one filter,
  one greeting.

  Data comes from GET /stats/cockpit (review queue, feedback received, open
  projects) and GET /user/scratchpad (drafts). Page content does not animate:
  the queues are simply there once their data is.
*/

const MINUTE = 60 * 1000;
const ROW_PREVIEW = 5;
const HISTORY_DAYS = 30;

const PHONE_QUEUE_LABELS = {
  review: "Review",
  feedback: "Feedback",
  drafts: "Drafts",
  projects: "Exams",
  activity: "Activity",
  history: "History",
};

/* A phone gets one queue at a time. The desktop shell can show the whole desk
   stacked; on a 390px screen that is a wall of unrelated work, so the queues
   become a tab row and only the selected one renders. */
function usePhoneLayout() {
  const query = "(max-width: 600px)";
  const [phone, setPhone] = useState(
    () =>
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia(query).matches,
  );
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return undefined;
    }
    const media = window.matchMedia(query);
    const onChange = () => setPhone(media.matches);
    setPhone(media.matches);
    media.addEventListener?.("change", onChange);
    return () => media.removeEventListener?.("change", onChange);
  }, []);
  return phone;
}

function ago(value) {
  if (!value) return "";
  const diff = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(diff) || diff < 0) return "";
  if (diff < MINUTE) return "now";
  if (diff < 60 * MINUTE) return `${Math.floor(diff / MINUTE)}m`;
  if (diff < 24 * 60 * MINUTE) return `${Math.floor(diff / (60 * MINUTE))}h`;
  return `${Math.floor(diff / (24 * 60 * MINUTE))}d`;
}

const DAY = 24 * 60 * MINUTE;

/* Personal history keeps the workspace feed's tone tokens: the dot is a
   category cue, not an icon. */
const HISTORY_KIND = {
  submission: "draft",
  feedback: "feedback",
  endorsement: "review",
  revision: "activity",
  comment: "activity",
  testsolve: "project",
  exam_published: "project",
  exam_lifecycle: "project",
};

/* The masthead greets this person and asks the one question the page exists
   to answer. The line is drawn once per visit by useGreeting, so re-renders
   and queue loads never reroll it. */
function Dateline({ firstName, userId }) {
  const greeting = useGreeting(firstName, userId);

  return (
    <>
      <h1
        className="v2-hub-greeting"
        data-greeting-id={greeting.id}
        aria-label={greeting.text}
      >
        {greeting.text.split(" ").map((word, index, words) => (
          <React.Fragment key={`${greeting.id}-${index}`}>
            <span className="v2-hub-greeting__w" style={{ "--i": index }}>
              {word}
            </span>
            {index < words.length - 1 ? " " : null}
          </React.Fragment>
        ))}
      </h1>
      <p className="v2-hub-greeting__sub">What are we working on today?</p>
    </>
  );
}

/* Each part of the meta line is its own cell, right-aligned in a fixed slot.
   A single joined string ends at the same edge but starts wherever the author
   name happens to end, so nothing lines up row to row. */
/* A queue waiting on the cockpit keeps its own bar and row geometry, so the
   page reads as "this is loading" rather than a row over empty sections. The
   whole block is decorative; Home announces the status once. */
function LoadingRows({ count = 3 }) {
  return (
    <div className="v2-hub-rows" aria-hidden="true">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="v2-hub-skel-row">
          <span className="v2-hub-skel-row__dot">
            <Skeleton width={8} height={8} radius={999} />
          </span>
          <Skeleton width={index % 2 ? "86%" : "70%"} height={12} />
          <Skeleton width={132} height={10} />
        </div>
      ))}
    </div>
  );
}

function Row({ to, code, title, latex, kind, extra, author, authorId, elo, age }) {
  const hasMeta = Boolean(extra || author || elo || age);
  return (
    <div className={`v2-hub-row${code ? " has-code" : ""}`}>
      {/* The row-wide link sits behind the content so the author can be a
          real link of its own; an anchor cannot contain another anchor. */}
      <Link
        className="v2-hub-row__hit"
        to={to}
        aria-label={[code, title].filter(Boolean).join(" ") || "Open"}
      />
      <span className={`v2-hub-row__dot is-${kind}`} aria-hidden="true" />
      {code ? <span className="v2-hub-row__code">{code}</span> : null}
      <span className="v2-hub-row__title">
        {latex ? <KatexRenderer latex={latex} preview /> : title}
      </span>
      {hasMeta ? (
        <span className="v2-hub-row__meta">
          {extra ? <span className="v2-hub-row__extra">{extra}</span> : null}
          {author ? (
            <UserLink className="v2-hub-row__author" userId={authorId} name={author} />
          ) : null}
          {elo ? (
            <span className="v2-hub-row__elo">
              <span className="v2-hub-row__elo-label">ELO</span>{" "}{elo}
            </span>
          ) : null}
          {age ? <span className="v2-hub-row__age">{age}</span> : null}
        </span>
      ) : null}
    </div>
  );
}

function Group({
  group,
  dragging = false,
  loading = false,
  skeleton = false,
  onDragStart,
  onDragOver,
  onDragEnd,
  onReorderKey,
}) {
  const [open, setOpen] = useState(true);
  const [showAllRows, setShowAllRows] = useState(false);
  const hiddenRows = Math.max(0, group.rows.length - ROW_PREVIEW);
  const rows = showAllRows ? group.rows : group.rows.slice(0, ROW_PREVIEW);

  return (
    <section
      className={`v2-hub-group${dragging ? " is-dragging" : ""}`}
      data-tone={group.tone || group.id}
      data-section-id={group.id}
      style={{ "--i": group.order }}
      aria-labelledby={`v2-hub-${group.id}`}
    >
      <div
        className="v2-hub-group__hd"
        draggable
        title="Drag to reorder"
        onDragStart={(event) => onDragStart?.(event, group.id)}
        onDragOver={(event) => {
          event.preventDefault();
          onDragOver?.(event, group.id);
        }}
        onDrop={(event) => {
          event.preventDefault();
          onDragEnd?.();
        }}
        onDragEnd={onDragEnd}
      >
        <button
          type="button"
          className="v2-hub-group__chevron"
          draggable={false}
          aria-expanded={open}
          aria-label={`${open ? "Collapse" : "Expand"} ${group.label}`}
          onClick={() => setOpen((value) => !value)}
        >
          <ChevronRight size={12} strokeWidth={2.2} aria-hidden />
        </button>
        {group.to ? (
          <Link
            className="v2-hub-group__link"
            id={`v2-hub-${group.id}`}
            to={group.to}
            draggable={false}
            aria-label={loading ? group.label : `${group.label}, ${group.count}`}
          >
            <span className="v2-hub-group__title">{group.label}</span>
            {loading ? null : <span className="v2-hub-group__count">{group.count}</span>}
          </Link>
        ) : (
          <span
            className="v2-hub-group__link"
            id={`v2-hub-${group.id}`}
          >
            <span className="v2-hub-group__title">{group.label}</span>
            {loading ? null : <span className="v2-hub-group__count">{group.count}</span>}
          </span>
        )}
        <button
          type="button"
          className="v2-hub-group__grip"
          draggable
          aria-label={`Reorder ${group.label} section`}
          aria-describedby="v2-hub-reorder-help"
          aria-keyshortcuts="ArrowUp ArrowDown"
          title={`Drag to reorder ${group.label}, or press Arrow Up or Arrow Down`}
          onDragStart={(event) => {
            event.stopPropagation();
            onDragStart?.(event, group.id, true);
          }}
          onKeyDown={(event) => onReorderKey?.(event, group.id)}
        >
          <GripVertical size={13} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </div>
      {open ? (
        <>
          {loading ? (
            skeleton ? <LoadingRows /> : null
          ) : rows.length ? (
            <div className="v2-hub-rows">
              {rows.map(({ key, ...row }) => (
                <Row key={key} {...row} />
              ))}
            </div>
          ) : (
            <p className="v2-hub-group__empty">{group.empty}</p>
          )}
          {!loading && hiddenRows > 0 ? (
            <button
              type="button"
              className="v2-hub-more"
              aria-expanded={showAllRows}
              onClick={() => setShowAllRows((value) => !value)}
            >
              {showAllRows ? "Show less" : `Show ${hiddenRows} more`}
            </button>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

export default function Home({ firstName = "", user = null }) {
  const [data, setData] = useState(null);
  const [drafts, setDrafts] = useState([]);
  const [loading, setLoading] = useState(true);
  const showSkeleton = useDelayedLoading(loading);
  // The cockpit drives every queue at once: until it answers there is no count
  // to print and no empty state to claim, only rows still on their way.
  const firstLoad = loading && !data;
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [sections, setSections] = useState(() => loadHomeSections(user?.id));
  const [draggingId, setDraggingId] = useState(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const filterRef = useRef(null);
  const filterButtonRef = useRef(null);
  const filterMenuRef = useRef(null);
  const deskListRef = useRef(null);
  const pendingMenuRects = useRef(null);
  const pendingDeskRects = useRef(null);
  const phone = usePhoneLayout();
  const [phoneQueue, setPhoneQueue] = useState("review");

  useEffect(() => {
    saveHomeSections(user?.id, sections);
  }, [sections, user?.id]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");

    Promise.allSettled([
      api.get("/stats/cockpit"),
      api.get("/user/scratchpad"),
    ]).then(([cockpitResult, draftsResult]) => {
      if (cancelled) return;
      if (cockpitResult.status === "fulfilled") {
        setData(cockpitResult.value.data || null);
      } else {
        setData(null);
        setError(
          cockpitResult.reason?.response?.data?.error?.message ||
            cockpitResult.reason?.message ||
            "Could not load what is waiting on you.",
        );
      }
      if (draftsResult.status === "fulfilled") {
        setDrafts(
          normalizeDraftFiles(draftsResult.value.data).sort(
            (a, b) => b.updatedAt - a.updatedAt,
          ),
        );
      } else {
        setDrafts([]);
      }
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const groups = useMemo(() => {
    const reviewQueue = Array.isArray(data?.reviewQueue) ? data.reviewQueue : [];
    const feedback = Array.isArray(data?.needsReview) ? data.needsReview : [];
    const projects = Array.isArray(data?.attention?.assembling)
      ? data.attention.assembling
      : [];
    const testsolveTodos = Array.isArray(data?.testsolveInvites)
      ? data.testsolveInvites
      : [];
    const activity = Array.isArray(data?.recentActivity) ? data.recentActivity : [];
    const historyItems = Array.isArray(data?.history) ? data.history : [];
    const historyCutoff = Date.now() - HISTORY_DAYS * DAY;
    const history = historyItems.filter((item) => {
      const at = new Date(item?.createdAt).getTime();
      return Number.isFinite(at) && at >= historyCutoff;
    });

    const list = [
      {
        id: "review",
        label: "Needs your review",
        to: "/review",
        count: reviewQueue.length,
        empty: "Nothing is waiting for your review.",
        rows: reviewQueue.map((problem) => ({
          key: problem.id,
          to: `/review/${encodeURIComponent(problem.id)}`,
          code: problem.displayId || "—",
          title: "Untitled problem",
          latex: previewStatement(problem.latex),
          author: problem.authorName || "",
          authorId: problem.authorId || "",
          elo: problem.eloRating == null ? "" : formatRating(problem.eloRating),
          age: ago(problem.createdAt),
          kind: "review",
        })),
      },
      {
        id: "feedback",
        label: "Feedback received",
        to: "/profile",
        count: feedback.length,
        empty: "No feedback yet.",
        rows: feedback.map((problem) => ({
          key: problem.id,
          to: `/problem/${encodeURIComponent(problem.id)}`,
          code: problem.displayId || "—",
          title: "Untitled problem",
          latex: previewStatement(problem.latex),
          extra: problem.unresolvedCount ? `${problem.unresolvedCount} open` : "",
          author: problem.lastFeedbackAuthor || "",
          authorId: problem.lastFeedbackAuthorId || "",
          elo: problem.eloRating == null ? "" : formatRating(problem.eloRating),
          age: ago(problem.lastFeedbackAt || problem.createdAt),
          kind: "feedback",
        })),
      },
      {
        id: "drafts",
        label: "Drafts",
        to: "/drafts",
        count: drafts.length,
        empty: "No drafts yet.",
        rows: drafts.map((draft) => ({
          key: draft.id,
          to: `/drafts/${encodeURIComponent(draft.id)}`,
          title: draft.name || "Untitled draft",
          age: ago(draft.updatedAt),
          kind: "draft",
        })),
      },
      {
        id: "projects",
        label: "Exams",
        to: "/exams",
        count: testsolveTodos.length + projects.length,
        empty: "No exams are being assembled.",
        rows: [
          ...testsolveTodos.map((invite) => ({
            key: `testsolve-${invite.id}`,
            to: `/exams/${encodeURIComponent(invite.examId)}/testsolve`,
            title: invite.examName || "Test-solve",
            extra: `Test-solve · ${invite.timeLimit || 60} min · Password ${invite.password || "—"}`,
            age: ago(invite.createdAt),
            kind: "project",
          })),
          ...projects.map((exam) => ({
            key: exam.id,
            to: `/exams/${encodeURIComponent(exam.id)}`,
            title: exam.name || "Untitled exam",
            extra: Number(exam.total)
              ? `${Number(exam.filled) || 0} of ${Number(exam.total)} placed`
              : `${Number(exam.filled) || 0} placed`,
            kind: "project",
          })),
        ],
      },
      {
        id: "activity",
        label: "Recent activity",
        to: "/inventory",
        count: activity.length,
        empty: "No recent activity yet.",
        rows: activity.map((item) => ({
          key: item.id,
          to: item.problemId
            ? `/problem/${encodeURIComponent(item.problemId)}`
            : item.examId
              ? `/exams/${encodeURIComponent(item.examId)}`
              : "/inventory",
          code: item.displayId || (item.examId ? "EXAM" : "—"),
          title: item.description || "Workspace update",
          age: ago(item.createdAt),
          kind: "activity",
        })),
      },
      {
        id: "history",
        label: "History",
        tone: "activity",
        to: null,
        count: history.length,
        empty: "No history in the last 30 days.",
        rows: history.map((item) => ({
          key: item.id,
          to: item.problemId
            ? `/problem/${encodeURIComponent(item.problemId)}`
            : item.examId
              ? `/exams/${encodeURIComponent(item.examId)}`
              : "/inventory",
          code: item.displayId || "",
          title: item.description || "Workspace update",
          age: ago(item.createdAt),
          kind: HISTORY_KIND[item.type] || "activity",
        })),
      },
    ];

    return list.map((group, order) => ({ ...group, order }));
  }, [data, drafts]);

  const byId = useMemo(
    () => new Map(groups.map((group) => [group.id, group])),
    [groups],
  );
  const visibleGroups = sections.order
    .map((id) => byId.get(id))
    .filter((group) => group && !sections.hidden.includes(group.id));
  const activeHidden = sections.hidden.filter((id) => byId.has(id));
  const countFor = (id) => byId.get(id)?.count || 0;
  const isEmptyWorkspace =
    !loading &&
    !error &&
    !firstLoad &&
    visibleGroups.length > 0 &&
    visibleGroups.every((group) => group.count === 0);
  const phoneGroup =
    visibleGroups.find((group) => group.id === phoneQueue) || visibleGroups[0] || null;

  useEffect(() => {
    if (!phone || !visibleGroups.length) return;
    if (!visibleGroups.some((group) => group.id === phoneQueue)) {
      setPhoneQueue(visibleGroups[0].id);
    }
  }, [phone, phoneQueue, visibleGroups]);

  const toggleGroup = (id) => {
    setSections((current) =>
      current.hidden.includes(id)
        ? { ...current, hidden: current.hidden.filter((item) => item !== id) }
        : { ...current, hidden: [...current.hidden, id] },
    );
  };

  /* Both lists are flex columns, so a reorder swaps their DOM nodes with no
     motion. Remember where everything sat before the state change; the layout
     effect below plays the difference after React commits. */
  const rememberPositions = () => {
    pendingMenuRects.current = captureRects(filterMenuRef.current, ".v2-hub-filter__item");
    pendingDeskRects.current = captureRects(deskListRef.current, ".v2-hub-group");
  };

  const shiftGroup = (id, delta) => {
    rememberPositions();
    setSections((current) => moveHomeSection(current, id, delta));
  };

  /* A queue can be dragged from its six-dot grip in the filter menu or from
     its colored bar on the desk. Both use the same live ordering state, so
     the other bars move as soon as the pointer crosses them. */
  const startGroupDrag = (event, id, allowButton = false) => {
    const target = event.target;
    const interactive = target?.closest?.("a, button");
    if (
      interactive &&
      !allowButton &&
      !interactive.classList?.contains("v2-hub-group__grip")
    ) {
      event.preventDefault();
      return;
    }
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      /* The grip is its own draggable button, so the browser would ghost that
         strip of dots alone. Hand it the row that owns the grip instead, and
         keep the grab point under the cursor instead of snapping to a corner. */
      const row = event.currentTarget?.closest?.(
        ".v2-hub-group__hd, .v2-hub-filter__item",
      );
      if (row && typeof event.dataTransfer.setDragImage === "function") {
        const rect = row.getBoundingClientRect();
        const grabX = Number.isFinite(event.clientX) ? event.clientX - rect.left : 0;
        const grabY = Number.isFinite(event.clientY) ? event.clientY - rect.top : 0;
        try {
          event.dataTransfer.setDragImage(row, grabX, grabY);
        } catch {
          /* Engines without an element drag image keep their default. */
        }
      }
      try {
        event.dataTransfer.setData("text/plain", id);
      } catch {
        /* Some browsers reject custom drag data; the order state is enough. */
      }
    }
    setDraggingId(id);
  };

  const endGroupDrag = () => setDraggingId(null);

  const overGroup = (event, targetId) => {
    if (!draggingId || draggingId === targetId) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const after = event.clientY >= rect.top + rect.height / 2;
    rememberPositions();
    setSections((current) => reorderHomeSection(current, draggingId, targetId, after));
  };

  const reorderWithKeyboard = (event, id) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    shiftGroup(id, event.key === "ArrowUp" ? -1 : 1);
  };

  const resetSections = () => {
    rememberPositions();
    setSections(defaultHomeSections());
  };

  const orderKey = sections.order.join("|");
  useLayoutEffect(() => {
    playRects(filterMenuRef.current, ".v2-hub-filter__item", pendingMenuRects.current);
    playRects(deskListRef.current, ".v2-hub-group", pendingDeskRects.current);
    pendingMenuRects.current = null;
    pendingDeskRects.current = null;
  }, [orderKey]);

  useEffect(() => {
    if (!filterOpen) return undefined;
    const closeOutside = (event) => {
      if (!filterRef.current?.contains(event.target)) setFilterOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key !== "Escape") return;
      setFilterOpen(false);
      filterButtonRef.current?.focus();
    };
    document.addEventListener("pointerdown", closeOutside, true);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside, true);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [filterOpen]);

  return (
    <>
      <Header
        className="v2-hdr--home"
        crumbs={<b>Dashboard</b>}
        right={
          <Link
            to="/write"
            className="v2-hdr-new-btn"
            title="Write a new problem"
          >
            <Plus size={13} strokeWidth={2} aria-hidden="true" />
            New Problem
          </Link>
        }
        showDemoButton={false}
        showFullscreenButton={false}
      />
      <div className="v2-page v2-page--home">
        <div className="v2-hub">
          <p id="v2-hub-reorder-help" className="v2-sr-only">
            Drag a six-dot handle or a colored queue bar to reorder it. With the keyboard,
            focus the handle and press Arrow Up or Arrow Down.
          </p>
          <div className="v2-hub-masthead">
            <Dateline firstName={firstName} userId={user?.id} />
            <details ref={filterRef} className="v2-hub-filter" open={filterOpen}>
            <summary
              ref={filterButtonRef}
              className={`v2-hub-filter__summary${activeHidden.length ? " is-active" : ""}`}
              aria-label="Filter queues"
              aria-expanded={filterOpen}
              aria-controls="v2-hub-filter-menu"
              title="Filter queues"
              onClick={(event) => {
                event.preventDefault();
                setFilterOpen((value) => !value);
              }}
            >
              <SlidersHorizontal size={13} strokeWidth={1.7} aria-hidden="true" />
            </summary>
            <div
              id="v2-hub-filter-menu"
              ref={filterMenuRef}
              className="v2-hub-filter__menu"
              role="group"
              aria-label="Show and order work"
            >
              {sections.order.map((id) => {
                const section = HOME_SECTIONS.find((entry) => entry.id === id);
                if (!section) return null;
                return (
                  <div
                    key={id}
                    data-section-id={id}
                    className={`v2-hub-filter__item${draggingId === id ? " is-dragging" : ""}`}
                    onDragOver={(event) => {
                      event.preventDefault();
                      overGroup(event, id);
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      endGroupDrag();
                    }}
                  >
                    <label>
                      <input
                        type="checkbox"
                        checked={!sections.hidden.includes(id)}
                        onChange={() => toggleGroup(id)}
                        aria-label={`Show ${section.label}`}
                      />
                      <span>{section.label}</span>
                      {firstLoad ? null : <em>{countFor(id)}</em>}
                    </label>
                    <button
                      type="button"
                      className="v2-hub-filter__grip"
                      draggable
                      aria-label={`Reorder ${section.label} from queue settings`}
                      aria-describedby="v2-hub-reorder-help"
                      aria-keyshortcuts="ArrowUp ArrowDown"
                      title={`Drag to reorder ${section.label}, or press Arrow Up or Arrow Down`}
                      onDragStart={(event) => startGroupDrag(event, id, true)}
                      onDragEnd={endGroupDrag}
                      onKeyDown={(event) => reorderWithKeyboard(event, id)}
                    >
                      <GripVertical size={13} strokeWidth={1.8} aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
              {sections.hidden.length ? (
                <button
                  type="button"
                  className="v2-hub-filter__all"
                  onClick={() => setSections((current) => ({ ...current, hidden: [] }))}
                >
                  Show all
                </button>
              ) : null}
              {isDefaultOrder(sections) ? null : (
                <button type="button" className="v2-hub-filter__all" onClick={resetSections}>
                  Reset order
                </button>
              )}
            </div>
            </details>
        </div>

        {error ? (
          <div className="v2-hub-error" role="alert">
            <AlertCircle size={14} strokeWidth={1.7} />
            <span>{error}</span>
            <button type="button" className="v2-hub-error__retry" onClick={() => setReloadKey((key) => key + 1)}>
              Retry
            </button>
          </div>
        ) : null}

        <DailyBrief
          brief={data?.dailyBrief}
          enabled={data?.dailyBriefEnabled === true}
        />

        {isEmptyWorkspace ? (
          <div className="v2-hub-onboard" role="region" aria-label="Getting started">
            <div className="v2-hub-onboard__header">
              <div className="v2-hub-onboard__pill">
                <Sparkles size={13} strokeWidth={2} aria-hidden="true" />
                <span>Getting started</span>
              </div>
              <h2 className="v2-hub-onboard__title">Welcome to PROSE</h2>
              <p className="v2-hub-onboard__lead">
                Your competition workspace is ready. Choose an action below or explore sample tournament data to see the platform in action.
              </p>
            </div>
            <div className="v2-hub-onboard__cards">
              <Link to="/demo" className="v2-hub-onboard__card is-highlight">
                <div className="v2-hub-onboard__card-icon">
                  <Sparkles size={18} strokeWidth={1.8} aria-hidden="true" />
                </div>
                <div className="v2-hub-onboard__card-info">
                  <h3>Launch Demo Workspace</h3>
                  <p>Tour a pre-filled competition (Riverside Open 2026) with 12 contest problems, peer reviews, and live exam PDF compilation.</p>
                </div>
                <span className="v2-hub-onboard__card-action">Try demo ›</span>
              </Link>
              <Link to="/write" className="v2-hub-onboard__card">
                <div className="v2-hub-onboard__card-icon">
                  <PenTool size={18} strokeWidth={1.8} aria-hidden="true" />
                </div>
                <div className="v2-hub-onboard__card-info">
                  <h3>Write a Problem</h3>
                  <p>Draft a math problem in LaTeX with real-time math previews, diagrams, and automated peer review queues.</p>
                </div>
                <span className="v2-hub-onboard__card-action">Open scratchpad ›</span>
              </Link>
              <Link to="/exams/new" className="v2-hub-onboard__card">
                <div className="v2-hub-onboard__card-icon">
                  <Layers size={18} strokeWidth={1.8} aria-hidden="true" />
                </div>
                <div className="v2-hub-onboard__card-info">
                  <h3>Assemble an Exam</h3>
                  <p>Create individual, team, or guts rounds, pin approved problems from your bank, and compile camera-ready TeX booklets.</p>
                </div>
                <span className="v2-hub-onboard__card-action">Create exam ›</span>
              </Link>
            </div>
          </div>
        ) : null}

        {visibleGroups.length ? (
          <div className="v2-hub-list" ref={deskListRef}>
            {phone ? (
              <div className="v2-hub-phone-tabs" role="tablist" aria-label="Work queues">
                {visibleGroups.map((group) => (
                  <button
                    key={group.id}
                    type="button"
                    role="tab"
                    aria-selected={phoneGroup?.id === group.id}
                    className={phoneGroup?.id === group.id ? "on" : ""}
                    onClick={() => setPhoneQueue(group.id)}
                  >
                    {PHONE_QUEUE_LABELS[group.id] || group.label}
                    {firstLoad ? null : <span>{group.count}</span>}
                  </button>
                ))}
              </div>
            ) : null}
            {firstLoad && showSkeleton ? (
              <span className="v2-sr-only" role="status">
                Loading your work…
              </span>
            ) : null}
            {(phone ? (phoneGroup ? [phoneGroup] : []) : visibleGroups).map((group) => (
              <Group
                key={group.id}
                group={group}
                loading={firstLoad}
                skeleton={firstLoad && showSkeleton}
                dragging={draggingId === group.id}
                onDragStart={startGroupDrag}
                onDragOver={overGroup}
                onDragEnd={endGroupDrag}
                onReorderKey={reorderWithKeyboard}
              />
            ))}
          </div>
        ) : null}

        {!loading && !error && !visibleGroups.length ? (
          <div className="v2-hub-empty">
            <p>Nothing in this view.</p>
            <button type="button" className="v2-hub-empty__button" onClick={() => setSections((current) => ({ ...current, hidden: [] }))}>
              Show all
            </button>
          </div>
        ) : null}
      </div>
    </div>
    </>
  );
}
