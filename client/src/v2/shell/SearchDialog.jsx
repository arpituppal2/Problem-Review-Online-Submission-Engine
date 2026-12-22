// Vitest compiles this component with the classic JSX runtime.
// eslint-disable-next-line no-unused-vars, unused-imports/no-unused-imports
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Archive,
  Check,
  ChevronDown,
  CircleDot,
  ClipboardCheck,
  Clock3,
  FileText,
  Files,
  Home,
  Inbox as InboxIcon,
  Keyboard,
  Layers,
  List,
  MessageCircle,
  MessagesSquare,
  Minus,
  Monitor,
  Moon,
  Palette,
  PanelLeft,
  PenLine,
  Plus,
  RotateCcw,
  Save,
  Search as SearchIcon,
  Settings as SettingsIcon,
  Sun,
  Tag,
  Trash2,
  Trophy,
  User,
  UserRound,
  X,
} from "lucide-react";
import api from "../../utils/api.js";
import { useScoutEnabled } from "../../utils/scout.js";
import KatexRenderer from "../../components/KatexRenderer.jsx";
import TagPill from "../components/TagPill.jsx";
import ScoutOrbIcon from "./ScoutOrbIcon.jsx";
import { useModal } from "../ui/useModal.js";
import { getThemePreference, resolveTheme, setThemePreference } from "../theme.js";
import {
  CONTRAST_MAX,
  CONTRAST_MIN,
  clearCustomTheme,
  getCustomTheme,
  refreshCustomTheme,
  writeCustomTheme,
} from "../themeCustomization.js";

const PAGES = [
  { id: "home", label: "Home", href: "/home" },
  { id: "inbox", label: "Inbox", href: "/inbox" },
  { id: "mine", label: "My problems", href: "/mine" },
  { id: "write", label: "Write a problem", href: "/write" },
  { id: "inventory", label: "Inventory", href: "/inventory" },
  { id: "review", label: "Review Problems", keywords: "review problems peer feedback critique", href: "/review" },
  { id: "exams", label: "Exams", href: "/exams" },
  { id: "drafts", label: "Drafts", href: "/drafts" },
  { id: "archive", label: "Archive", href: "/archive" },
  { id: "leaderboard", label: "Leaderboard", href: "/leaderboard" },
  { id: "discussions", label: "Discussions", href: "/discussions" },
  { id: "settings", label: "Settings", href: "/settings" },
  { id: "profile", label: "Profile", href: "/profile" },
];

const PAGE_ICONS = {
  home: Home,
  inbox: InboxIcon,
  mine: List,
  write: PenLine,
  inventory: Layers,
  review: ClipboardCheck,
  exams: FileText,
  drafts: Files,
  archive: Archive,
  leaderboard: Trophy,
  discussions: MessagesSquare,
  settings: SettingsIcon,
  profile: UserRound,
};

const THEME_COMMANDS = [
  { id: "system", label: "Use system theme", hint: "Follow the operating system", icon: Monitor },
  { id: "light", label: "Use light theme", hint: "Always light", icon: Sun },
  { id: "dark", label: "Use dark theme", hint: "Always dark", icon: Moon },
];

const SEARCH_HISTORY_KEY = "prose:search_history";

/* The universal palette should answer the page you are looking at before it
   spills into the rest of the workspace. Each rule names the result group that
   belongs to the current surface; archive tabs can narrow further by stage. */
function currentPageScope(pathname = "", search = "") {
  const tab = new URLSearchParams(search).get("tab");
  if (pathname.startsWith("/archive")) {
    if (pathname.includes("/hall-of-fame")) {
      return { area: "problems", stage: "Hall of Fame" };
    }
    if (tab === "library") return { area: "exams" };
    if (tab === "published") return { area: "problems", stage: "Published" };
    return { area: "problems", stage: "Archived" };
  }
  if (
    /^\/(?:inventory|problem|problems|review|home|dashboard|mine|my-problems|my-reviews|write|drafts|scratchpad)(?:\/|$)/.test(
      pathname,
    )
  ) {
    return { area: "problems", notStage: "Archived" };
  }
  if (/^\/exams(?:\/|$)/.test(pathname)) return { area: "exams" };
  if (/^\/(?:leaderboard|profile|users)(?:\/|$)/.test(pathname)) {
    return { area: "people" };
  }
  if (/^\/discussions(?:\/|$)/.test(pathname)) return { area: "conversations" };
  if (
    /^\/(?:settings|changelog|help|pricing|about|security|privacy|terms|contact)(?:\/|$)/.test(
      pathname,
    )
  ) {
    return { area: "pages" };
  }
  return null;
}

const BLANK_FILTERS = {
  from: "all",
  area: "all",
  status: "all",
  topic: "",
};

const AREA_OPTIONS = [
  { value: "all", label: "Everywhere" },
  { value: "problems", label: "Problems" },
  { value: "exams", label: "Exams" },
  { value: "conversations", label: "Conversations" },
  { value: "people", label: "People" },
  { value: "pages", label: "Pages" },
];

const STATUS_OPTIONS = [
  { value: "all", label: "Any status" },
  { value: "Active", label: "Active" },
  { value: "Idea", label: "Idea" },
  { value: "Needs Review", label: "Needs review" },
  { value: "Endorsed", label: "Endorsed" },
  { value: "Resolved", label: "Resolved" },
  { value: "Hall of Fame", label: "Hall of Fame" },
  { value: "Published", label: "Published" },
  { value: "Archived", label: "Archived" },
];

const STATUS_LABELS = Object.fromEntries(
  STATUS_OPTIONS.map((option) => [option.value, option.label]),
);
const AREA_LABELS = Object.fromEntries(
  AREA_OPTIONS.map((option) => [option.value, option.label]),
);

const blankFilters = () => ({ ...BLANK_FILTERS });

function matchingPages(query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return PAGES.filter(
    (page) =>
      page.label.toLowerCase().includes(q) ||
      page.id.includes(q) ||
      (page.keywords && page.keywords.toLowerCase().includes(q)),
  ).map((page) => ({ ...page, kind: "page" }));
}

/** First meaningful line of a statement, so the row previews real maths. */
function firstMathLine(text) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const line = clean.split(/(?<=\.)\s/)[0] || clean;
  return line.length > 120 ? `${line.slice(0, 120)}…` : line;
}

function memberName(member) {
  return (
    member?.name ||
    [member?.firstName, member?.lastName].filter(Boolean).join(" ").trim() ||
    member?.initials ||
    member?.email ||
    "Team member"
  );
}

function memberInitials(member) {
  if (member?.initials) return member.initials;
  return memberName(member)
    .split(/\s+/)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function normalizeMembers(response) {
  const raw = Array.isArray(response)
    ? response
    : response?.roster || response?.users || response?.members || [];
  const seen = new Set();
  return raw
    .map((entry) => {
      const member =
        entry?.user && typeof entry.user === "object"
          ? { ...entry.user, role: entry.role || entry.user.role }
          : entry;
      return {
        id: member?.id || member?.userId,
        name: memberName(member),
        initials: memberInitials(member),
        role: member?.role || member?.membershipRole || "",
      };
    })
    .filter((member) => {
      const name = String(member.name || "").trim();
      const key = name.toLowerCase();
      if (!name || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function sanitizeFilters(filters) {
  const source = filters && typeof filters === "object" ? filters : {};
  return {
    from: typeof source.from === "string" && source.from ? source.from : "all",
    area: AREA_LABELS[source.area] ? source.area : "all",
    status: STATUS_LABELS[source.status] ? source.status : "all",
    topic: typeof source.topic === "string" ? source.topic : "",
  };
}

function loadHistory() {
  try {
    const raw = JSON.parse(
      window.localStorage.getItem(SEARCH_HISTORY_KEY) || "[]",
    );
    if (!Array.isArray(raw)) return [];
    return raw
      .map((entry) => {
        if (typeof entry === "string") {
          return { q: entry, filters: blankFilters() };
        }
        return {
          q: typeof entry?.q === "string" ? entry.q : "",
          filters: sanitizeFilters(entry?.filters),
        };
      })
      .filter((entry) => entry.q.trim())
      .slice(0, 6);
  } catch {
    return [];
  }
}

function saveHistory(entries) {
  try {
    window.localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(entries));
  } catch {
    /* Search still works when storage is blocked. */
  }
}

function filtersCount(filters) {
  return [
    filters.from !== "all",
    filters.area !== "all",
    filters.status !== "all",
    Boolean(filters.topic.trim()),
  ].filter(Boolean).length;
}

function historyTokens(filters) {
  const tokens = [];
  if (filters.from !== "all") tokens.push(`from: ${filters.from}`);
  if (filters.area !== "all") tokens.push(`in: ${AREA_LABELS[filters.area]}`);
  if (filters.status !== "all") {
    tokens.push(`status: ${STATUS_LABELS[filters.status]}`);
  }
  if (filters.topic.trim()) tokens.push(`topic: ${filters.topic.trim()}`);
  return tokens;
}

function itemAuthor(value) {
  if (!value) return "";
  if (typeof value === "string") return value;
  return (
    [value.firstName, value.lastName].filter(Boolean).join(" ").trim() ||
    value.name ||
    value.initials ||
    ""
  );
}

/**
 * One dropdown in the header filter row. The trigger states the current value
 * (`From: Anyone`), the panel lists the choices, and picking one leaves the
 * results list exactly where it was — the list never gets replaced by a menu.
 */
function FilterMenu({
  label,
  icon,
  value,
  active,
  open,
  onToggle,
  options,
  selected,
  onSelect,
  loading = false,
  emptyLabel = "",
}) {
  return (
    <div className="v2-search__filterwrap">
      <button
        type="button"
        className={`v2-search__filter${active ? " on" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${value}`}
        onClick={onToggle}
      >
        {icon}
        <span className="v2-search__filter-text">
          <em>{label}</em>
          {value}
        </span>
        <ChevronDown size={11} strokeWidth={1.8} aria-hidden="true" />
      </button>
      {open ? (
        <div className="v2-search__popover" role="listbox" aria-label={label}>
          {loading ? <p className="v2-search__empty">Loading team…</p> : null}
          {options.map((option) => {
            const on = selected === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={on}
                className={`v2-search__option${on ? " on" : ""}`}
                onClick={() => onSelect(option.value)}
              >
                <span className="v2-search__option-copy">
                  <span>{option.label}</span>
                  {option.hint ? <small>{option.hint}</small> : null}
                </span>
                {on ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : null}
              </button>
            );
          })}
          {!loading && !options.length && emptyLabel ? (
            <p className="v2-search__empty">{emptyLabel}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * `/` / sidebar search — the command palette.
 *
 * Filters live in the dialog header, beside the query: author, workspace area,
 * status, and topic. Picking one narrows the server's real result projection
 * without covering the list, and a filter on its own browses that slice (a
 * member filter searches their name, which the server answers with their
 * problems). Results stay grouped by type, and every group collapses from its
 * header.
 */
export default function SearchDialog({ open, onClose, initialQuery = "" }) {
  const scoutEnabled = useScoutEnabled();
  const navigate = useNavigate();
  const { pathname, search: locationSearch } = useLocation();
  const inputRef = useRef(null);
  const panelRef = useRef(null);
  const activeRowRef = useRef(null);
  const [q, setQ] = useState(initialQuery);
  const [groups, setGroups] = useState([]);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(0);
  const [members, setMembers] = useState([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [filters, setFilters] = useState(blankFilters);
  const [menu, setMenu] = useState(null);
  const [collapsed, setCollapsed] = useState({});
  const [history, setHistory] = useState(loadHistory);

  const requestClose = useModal({
    open,
    onClose,
    panelRef,
    initialFocusRef: inputRef,
  });

  useEffect(() => {
    if (!open) return;
    setQ(initialQuery || "");
    setGroups([]);
    setBusy(false);
    setActive(0);
    setMenu(null);
    setCollapsed({});
    setFilters(blankFilters());
    setHistory(loadHistory());
  }, [open, initialQuery]);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setMembersLoading(true);
    (async () => {
      let response;
      try {
        response = await api.get("/workspace/roster");
      } catch {
        response = null;
      }
      if (cancelled) return;
      setMembers(normalizeMembers(response?.data));
      setMembersLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  // Close a header dropdown when the pointer lands anywhere else.
  useEffect(() => {
    if (!menu) return undefined;
    const handle = (event) => {
      if (!event.target.closest?.(".v2-search__filterwrap")) setMenu(null);
    };
    document.addEventListener("mousedown", handle);
    return () => document.removeEventListener("mousedown", handle);
  }, [menu]);

  const typedQuery = q.trim();
  // A filter alone still browses: `from` and `topic` carry a term the server
  // can answer, so the list appears without the reader typing anything.
  const browseQuery =
    filters.from !== "all" ? filters.from : filters.topic.trim();
  const effectiveQuery = typedQuery || browseQuery;

  useEffect(() => {
    if (!open) return undefined;
    if (!effectiveQuery) {
      setGroups([]);
      setBusy(false);
      return undefined;
    }
    let cancelled = false;
    const handle = setTimeout(async () => {
      setBusy(true);
      try {
        const res = await api.get("/search", {
          params: { q: effectiveQuery },
        });
        if (cancelled) return;
        const data = res.data || {};
        const next = [];
        const push = (title, area, rows, map) => {
          const list = Array.isArray(rows) ? rows : [];
          if (!list.length) return;
          next.push({
            title,
            area,
            items: list.slice(0, 8).map(map),
          });
        };
        push("Problems", "problems", data.problems || data.Problems, (p) => ({
          id: p.id || p.displayId,
          kind: "problem",
          label: p.displayId || p.title || "Problem",
          preview: firstMathLine(p.snippet || p.latex || p.title || ""),
          topics: Array.isArray(p.topics) ? p.topics.slice(0, 2) : [],
          stage: p.stage || "",
          difficulty: p.difficulty,
          author: itemAuthor(p.author),
          authorId: p.authorId || "",
          href: `/problem/${encodeURIComponent(p.displayId || p.id)}`,
        }));
        push("Exams", "exams", data.exams || data.Exams, (e) => ({
          id: e.id,
          kind: "exam",
          label: e.name || e.title || "Exam",
          sub:
            [e.roundType, e.roundName].filter(Boolean).join(" · ") ||
            e.status ||
            "Exam",
          href: `/exams/${encodeURIComponent(e.id)}`,
        }));
        push("Conversations", "conversations", data.conversations, (c) => ({
          id: c.id,
          kind: "conversation",
          label: c.title || "Conversation",
          sub: [
            c.isGroup ? "Private channel" : "Direct message",
            Array.isArray(c.members) && c.members.length
              ? `with ${c.members.join(", ")}`
              : "",
          ]
            .filter(Boolean)
            .join(" · "),
          href: `/discussions/dm/${encodeURIComponent(c.id)}`,
        }));
        push("People", "people", data.people || data.users || data.People, (u) => ({
          id: u.id,
          kind: "person",
          label:
            u.name ||
            [u.firstName, u.lastName].filter(Boolean).join(" ") ||
            u.initials ||
            u.email ||
            "Member",
          sub: [u.initials, u.role].filter(Boolean).join(" · ") || "Team member",
          href: `/users/${encodeURIComponent(u.id)}`,
        }));
        const pages = matchingPages(effectiveQuery);
        if (pages.length) {
          next.push({
            title: "Pages",
            area: "pages",
            items: pages.slice(0, 6),
          });
        }
        setGroups(next.filter((group) => group.items.length));
        setActive(0);
      } catch {
        if (!cancelled) {
          const pages = matchingPages(effectiveQuery);
          setGroups(
            pages.length
              ? [{ title: "Pages", area: "pages", items: pages.slice(0, 6) }]
              : [],
          );
          setActive(0);
        }
      } finally {
        if (!cancelled) setBusy(false);
      }
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [effectiveQuery, open]);

  const filteredGroups = useMemo(() => {
    const topicNeedle = filters.topic.trim().toLowerCase();
    return groups
      .map((group) => {
        if (filters.area !== "all" && group.area !== filters.area) {
          return { ...group, items: [] };
        }
        const items = group.items.filter((item) => {
          if (filters.from !== "all") {
            if (item.kind !== "problem") return false;
            if (
              String(item.author || "").toLowerCase() !==
              filters.from.toLowerCase()
            ) {
              return false;
            }
          }
          if (filters.status !== "all") {
            if (
              item.kind !== "problem" ||
              String(item.stage || "").toLowerCase() !==
                filters.status.toLowerCase()
            ) {
              return false;
            }
          }
          if (topicNeedle) {
            if (
              item.kind !== "problem" ||
              !(item.topics || []).some((topic) =>
                String(topic).toLowerCase().includes(topicNeedle),
              )
            ) {
              return false;
            }
          }
          return true;
        });
        return { ...group, items };
      })
      .filter((group) => group.items.length);
  }, [filters, groups]);

  /* Keep current-surface matches inside their own type group, sorted ahead of
     the rest and marked "This page". Splitting them into an "On this page"
     group made one search look like two result sets and hid why an archived
     row was not on the page. */
  const pageGroups = useMemo(() => {
    const scope = currentPageScope(pathname, locationSearch);
    if (!scope) return filteredGroups;

    let found = false;
    const annotated = filteredGroups.map((group) => {
      if (group.area !== scope.area) return group;
      let hasPage = false;
      const items = group.items.map((item) => {
        const stage = String(item.stage || "");
        const onPage =
          (!scope.stage || stage === scope.stage) &&
          (!scope.notStage || stage !== scope.notStage);
        if (!onPage) return item;
        hasPage = true;
        found = true;
        return { ...item, onPage: true };
      });
      if (!hasPage) return group;
      return {
        ...group,
        items: items.sort(
          (a, b) => Number(Boolean(b.onPage)) - Number(Boolean(a.onPage)),
        ),
      };
    });

    if (!found) return filteredGroups;
    return annotated.sort(
      (a, b) =>
        Number(b.items.some((item) => item.onPage)) -
        Number(a.items.some((item) => item.onPage)),
    );
  }, [filteredGroups, locationSearch, pathname]);

  const themePreference = getThemePreference();
  const resolvedTheme = resolveTheme(themePreference);
  const appearanceMode = resolvedTheme === "dark" ? "dark" : "light";
  const currentAppearance = getCustomTheme(appearanceMode);
  const sidebarCollapsed =
    typeof document !== "undefined" &&
    document.querySelector(".v2-app")?.getAttribute("data-collapsed") === "1";
  const isMobileViewport =
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(max-width: 600px)").matches);

  const commandGroups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    // A filter without a typed query is a browse action, not a command hunt.
    if (!needle && browseQuery) return [];
    const matches = (item) => {
      if (!needle) return true;
      return `${item.label} ${item.hint || ""} ${item.keywords || ""}`
        .toLowerCase()
        .includes(needle);
    };

    const actions = [];
    if (/^\/write(?:\/|$)/.test(pathname)) {
      actions.push({
        id: "save-draft",
        kind: "command",
        label: "Save to Drafts",
        hint: "Save the current Write draft",
        keywords: "save to drafts add to drafts save draft scratchpad",
        icon: Save,
        run: () => window.dispatchEvent(new Event("prose:save-draft")),
      });
    }

    const navigation = PAGES.map((page) => ({
      id: `go-${page.id}`,
      kind: "command",
      label: page.label,
      hint: page.href === "/settings" ? "Appearance, members and workspace" : "Open page",
      keywords: `go navigate open tab ${page.id} ${page.label} ${page.keywords || ""}`,
      icon: PAGE_ICONS[page.id],
      href: page.href,
      selected:
        pathname === page.href ||
        (page.href !== "/home" && pathname.startsWith(`${page.href}/`)),
    }));

    const workspace = [
      {
        id: "toggle-sidebar",
        kind: "command",
        label: isMobileViewport
          ? "Toggle navigation"
          : sidebarCollapsed
            ? "Open sidebar"
            : "Collapse sidebar",
        hint: "Workspace rail",
        keywords: "sidebar navigation rail collapse open toggle",
        icon: PanelLeft,
        shortcut: isMobileViewport ? undefined : "⌘B",
        run: () => {
          if (isMobileViewport) {
            document.querySelector(".v2-mobile-nav-toggle")?.click();
          } else {
            window.dispatchEvent(new Event("prose:toggle-sidebar"));
          }
        },
      },
      {
        id: "open-chat",
        kind: "command",
        label: "Open live chat",
        hint: "Workspace conversation",
        keywords: "chat messages conversation",
        icon: MessageCircle,
        run: () => window.dispatchEvent(new Event("prose:open-chat")),
      },
      {
        id: "open-shortcuts",
        kind: "command",
        label: "Keyboard shortcuts",
        hint: "Open the shortcut sheet",
        keywords: "keys keyboard help shortcuts",
        icon: Keyboard,
        shortcut: "?",
        run: () => window.dispatchEvent(new Event("prose:open-shortcuts")),
      },
    ];
    if (scoutEnabled) {
      workspace.push({ id: 'scout-page', kind: 'command', label: 'Scout conversations', hint: 'Open saved chats', keywords: 'scout history', icon: ScoutOrbIcon, href: '/scout' });
      workspace.push({
        id: "open-scout",
        kind: "command",
        label: "Open Scout",
        hint: "Draft, review and benchmark",
        keywords: "scout ai assistant scout",
        icon: ScoutOrbIcon,
        run: () => window.dispatchEvent(new Event("prose:open-scout")),
      });
    }

    const appearance = THEME_COMMANDS.map((command) => ({
      ...command,
      kind: "command",
      keywords: `theme appearance colors ${command.id}`,
      selected: themePreference === command.id,
      run: () => setThemePreference(command.id),
    }));
    appearance.push({
      id: "customize-colors",
      kind: "command",
      label: "Customize colors and contrast",
      hint: "Open Appearance",
      keywords: "appearance accent sidebar main color contrast customize",
      icon: Palette,
      href: "/settings?section=Appearance",
    });
    if (currentAppearance.contrast < CONTRAST_MAX) {
      appearance.push({
        id: "contrast-up",
        kind: "command",
        label: "Increase contrast",
        hint: `Current ${currentAppearance.contrast}`,
        keywords: "contrast higher stronger accessibility",
        icon: Plus,
        run: () => {
          const next = Math.min(CONTRAST_MAX, currentAppearance.contrast + 5);
          writeCustomTheme({ ...currentAppearance, contrast: next }, appearanceMode);
          refreshCustomTheme();
        },
      });
    }
    if (currentAppearance.contrast > CONTRAST_MIN) {
      appearance.push({
        id: "contrast-down",
        kind: "command",
        label: "Decrease contrast",
        hint: `Current ${currentAppearance.contrast}`,
        keywords: "contrast lower softer accessibility",
        icon: Minus,
        run: () => {
          const next = Math.max(CONTRAST_MIN, currentAppearance.contrast - 5);
          writeCustomTheme({ ...currentAppearance, contrast: next }, appearanceMode);
          refreshCustomTheme();
        },
      });
    }
    appearance.push({
      id: "reset-appearance",
      kind: "command",
      label: "Reset appearance",
      hint: "Default colors and contrast",
      keywords: "reset colors contrast theme appearance",
      icon: RotateCcw,
      run: () => {
        clearCustomTheme(appearanceMode);
        refreshCustomTheme();
      },
    });

    const groups = [
      { title: "Actions", area: "commands", items: actions },
      { title: "Workspace", area: "commands", items: workspace },
      { title: "Appearance", area: "commands", items: appearance },
      { title: "Go to", area: "commands", items: navigation },
    ];
    return groups
      .map((group) => ({ ...group, items: group.items.filter(matches) }))
      .filter((group) => group.items.length > 0);
  }, [
    q,
    browseQuery,
    pathname,
    sidebarCollapsed,
    isMobileViewport,
    themePreference,
    appearanceMode,
    currentAppearance,
    scoutEnabled,
  ]);

  const commandHrefs = useMemo(
    () =>
      new Set(
        commandGroups
          .flatMap((group) => group.items)
          .map((item) => item.href)
          .filter(Boolean),
      ),
    [commandGroups],
  );

  const displayGroups = useMemo(() => {
    const searchGroups = pageGroups
      .map((group) => ({
        ...group,
        items: group.items.filter(
          (item) => !item.href || !commandHrefs.has(item.href),
        ),
      }))
      .filter((group) => group.items.length > 0);
    return [...commandGroups, ...searchGroups];
  }, [commandGroups, commandHrefs, pageGroups]);

  const visibleGroups = useMemo(
    () => displayGroups.filter((group) => !collapsed[group.title]),
    [collapsed, displayGroups],
  );

  const flat = useMemo(
    () => visibleGroups.flatMap((group) => group.items),
    [visibleGroups],
  );

  const totalResults = useMemo(
    () => displayGroups.reduce((sum, group) => sum + group.items.length, 0),
    [displayGroups],
  );
  const activeCount = filtersCount(filters);
  const showResults = Boolean(effectiveQuery) || displayGroups.length > 0;

  useEffect(() => {
    if (!open) return;
    activeRowRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [active, flat.length, open]);

  useEffect(() => {
    setActive((index) => Math.min(index, Math.max(0, flat.length - 1)));
  }, [flat.length]);

  if (!open) return null;

  const rememberSearch = (query, snapshot) => {
    const text = String(query || "").trim();
    if (!text) return;
    const entry = {
      q: text,
      filters: sanitizeFilters(snapshot),
    };
    setHistory((current) => {
      const next = [
        entry,
        ...current.filter(
          (row) =>
            !(
              row.q === entry.q &&
              JSON.stringify(row.filters) === JSON.stringify(entry.filters)
            ),
        ),
      ].slice(0, 6);
      saveHistory(next);
      return next;
    });
  };

  const openItem = (item) => {
    if (!item) return;
    if (item.kind === "command") {
      requestClose();
      // Let the palette leave the stack before a command opens another surface
      // or changes the theme behind it.
      window.setTimeout(() => {
        if (item.href) navigate(item.href);
        else item.run?.();
      }, 0);
      return;
    }
    rememberSearch(q, filters);
    requestClose();
    navigate(item.href);
  };

  const focusInput = () => {
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const chooseFilter = (key, value) => {
    setFilters((current) => ({ ...current, [key]: value }));
    setMenu(null);
    setActive(0);
    focusInput();
  };

  const clearAllFilters = () => {
    setFilters(blankFilters());
    setMenu(null);
    setActive(0);
    focusInput();
  };

  const toggleGroup = (title) => {
    setCollapsed((current) => ({ ...current, [title]: !current[title] }));
    setActive(0);
  };

  const restoreHistory = (entry) => {
    setQ(entry.q);
    setFilters(sanitizeFilters(entry.filters));
    setMenu(null);
    setActive(0);
    focusInput();
  };

  const fromOptions = [
    { value: "all", label: "Anyone", hint: "Clear this filter" },
    ...members.map((member) => ({
      value: member.name,
      label: member.name,
      hint: member.role || member.initials,
    })),
  ];

  const renderFilters = () => (
    <div className="v2-search__filters" role="group" aria-label="Filters">
      <FilterMenu
        label="From"
        icon={<User size={12} strokeWidth={1.7} aria-hidden="true" />}
        value={filters.from === "all" ? "Anyone" : filters.from}
        active={filters.from !== "all"}
        open={menu === "from"}
        onToggle={() => setMenu(menu === "from" ? null : "from")}
        options={fromOptions}
        selected={filters.from}
        onSelect={(value) => chooseFilter("from", value)}
        loading={membersLoading}
        emptyLabel="No team members found."
      />
      <FilterMenu
        label="In"
        icon={<Layers size={12} strokeWidth={1.7} aria-hidden="true" />}
        value={AREA_LABELS[filters.area]}
        active={filters.area !== "all"}
        open={menu === "area"}
        onToggle={() => setMenu(menu === "area" ? null : "area")}
        options={AREA_OPTIONS}
        selected={filters.area}
        onSelect={(value) => chooseFilter("area", value)}
      />
      <FilterMenu
        label="Status"
        icon={<CircleDot size={12} strokeWidth={1.7} aria-hidden="true" />}
        value={STATUS_LABELS[filters.status]}
        active={filters.status !== "all"}
        open={menu === "status"}
        onToggle={() => setMenu(menu === "status" ? null : "status")}
        options={STATUS_OPTIONS}
        selected={filters.status}
        onSelect={(value) => chooseFilter("status", value)}
      />
      <label className="v2-search__topic">
        <Tag size={12} strokeWidth={1.7} aria-hidden="true" />
        <input
          value={filters.topic}
          size={Math.max(6, filters.topic.length + 1)}
          aria-label="Filter by topic"
          placeholder="Topic"
          onChange={(event) => {
            const topic = event.target.value;
            setFilters((current) => ({ ...current, topic }));
            setMenu(null);
            setActive(0);
          }}
        />
      </label>
      {activeCount ? (
        <button
          type="button"
          className="v2-search__active-clear"
          onClick={clearAllFilters}
        >
          Clear
        </button>
      ) : null}
    </div>
  );

  const renderHistory = () => (
    <div className="v2-search__history">
      <div className="v2-search__history-head">
        <span>History</span>
        {history.length > 0 ? (
          <button
            type="button"
            className="v2-search__icon-button"
            aria-label="Clear search history"
            title="Clear search history"
            onClick={() => {
              setHistory([]);
              try {
                window.localStorage.removeItem(SEARCH_HISTORY_KEY);
              } catch {
                /* ignore */
              }
            }}
          >
            <Trash2 size={14} strokeWidth={1.7} />
          </button>
        ) : null}
      </div>
      {history.length > 0 ? (
        history.map((entry, index) => (
          <button
            key={`${entry.q}-${index}`}
            type="button"
            className="v2-search__history-row"
            onClick={() => restoreHistory(entry)}
          >
            <Clock3 size={15} strokeWidth={1.7} aria-hidden="true" />
            <span className="v2-search__history-query">{entry.q}</span>
            {historyTokens(entry.filters).length > 0 ? (
              <span className="v2-search__history-tokens">
                {historyTokens(entry.filters).map((token) => (
                  <em key={token}>{token}</em>
                ))}
              </span>
            ) : null}
          </button>
        ))
      ) : (
        <p className="v2-search__history-empty">
          Recent searches will appear here.
        </p>
      )}
    </div>
  );

  const renderResults = () => {
    if (busy && !flat.length) {
      return <p className="v2-search__empty">Searching…</p>;
    }
    if (!totalResults) {
      return (
        <div className="v2-search__empty-state">
          <p className="v2-search__empty">
            No matches{activeCount ? " with these filters" : ""}.
          </p>
          {activeCount ? (
            <button
              type="button"
              className="v2-search__text-button"
              onClick={clearAllFilters}
            >
              Clear filters
            </button>
          ) : null}
        </div>
      );
    }
    let index = -1;
    return displayGroups.map((group) => {
      const isCollapsed = Boolean(collapsed[group.title]);
      return (
        <div key={group.title} className="v2-search__grp">
          <button
            type="button"
            className="v2-search__gt"
            aria-expanded={!isCollapsed}
            onClick={() => toggleGroup(group.title)}
          >
            <span className="v2-search__gt-label">
              <ChevronDown
                size={13}
                strokeWidth={1.8}
                className={isCollapsed ? "is-collapsed" : undefined}
                aria-hidden="true"
              />
              <span>{group.title}</span>
            </span>
            <span className="v2-search__gt-count">{group.items.length}</span>
          </button>
          {!isCollapsed
            ? group.items.map((item) => {
                index += 1;
                const rowIndex = index;
                const on = rowIndex === active;
                const CommandIcon = item.icon;
                return (
                  <button
                    key={`${group.title}-${item.id}-${rowIndex}`}
                    id={`v2-search-row-${rowIndex}`}
                    type="button"
                    role="option"
                    aria-selected={on}
                    ref={on ? activeRowRef : undefined}
                    className={`v2-search__row${on ? " on" : ""}${item.kind === "command" ? " is-command" : ""}`}
                    onMouseEnter={() => setActive(rowIndex)}
                    onClick={() => openItem(item)}
                  >
                    {item.kind === "command" ? (
                      <>
                        {CommandIcon ? (
                          <span className="v2-search__cmd-icon" aria-hidden="true">
                            <CommandIcon size={15} strokeWidth={1.7} />
                          </span>
                        ) : null}
                        <span className="v2-search__cmd-copy">
                          <span className="v2-search__plain-label">{item.label}</span>
                          {item.hint ? <em>{item.hint}</em> : null}
                        </span>
                        {item.selected ? (
                          <Check
                            className="v2-search__cmd-check"
                            size={14}
                            strokeWidth={2}
                            aria-hidden="true"
                          />
                        ) : null}
                        {item.shortcut ? (
                          <kbd className="v2-search__cmd-kbd">{item.shortcut}</kbd>
                        ) : null}
                      </>
                    ) : item.preview ? (
                      <>
                        <span className="v2-search__code mono">{item.label}</span>
                        <span className="v2-search__preview">
                          <KatexRenderer latex={item.preview} preview />
                        </span>
                        <span className="v2-search__meta">
                          {item.onPage ? (
                            <span className="v2-search__onpage">
                              <Home size={10} strokeWidth={2} aria-hidden="true" />
                              This page
                            </span>
                          ) : null}
                          {item.topics.map((topic) => (
                            <TagPill key={topic} tag={topic} />
                          ))}
                          {item.stage ? (
                            <span className="v2-search__stage">
                              <i aria-hidden="true" />
                              {item.stage}
                            </span>
                          ) : null}
                          {item.author ? (
                            <span className="v2-search__author">
                              {item.author}
                            </span>
                          ) : null}
                          {item.difficulty != null ? (
                            <span className="v2-search__chip mono">
                              {item.difficulty}/10
                            </span>
                          ) : null}
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="v2-search__plain-label">
                          {item.label}
                        </span>
                        {item.sub ? <em>{item.sub}</em> : null}
                        {item.onPage ? (
                          <span className="v2-search__onpage">
                            <Home size={10} strokeWidth={2} aria-hidden="true" />
                            This page
                          </span>
                        ) : null}
                      </>
                    )}
                  </button>
                );
              })
            : null}
        </div>
      );
    });
  };

  return createPortal(
    <div
      ref={panelRef}
      className="v2-search-scrim"
      role="dialog"
      aria-modal="true"
      aria-label="Search"
      tabIndex={-1}
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <div className="v2-search">
        <div className="v2-search__bar">
          <SearchIcon size={16} strokeWidth={1.6} aria-hidden="true" />
          <input
            ref={inputRef}
            value={q}
            onChange={(event) => {
              setQ(event.target.value);
              setActive(0);
              setMenu(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                if (!showResults || !flat.length) return;
                event.preventDefault();
                setActive((index) => (index + 1) % flat.length);
                return;
              }
              if (event.key === "ArrowUp") {
                if (!showResults || !flat.length) return;
                event.preventDefault();
                setActive((index) => (index - 1 + flat.length) % flat.length);
                return;
              }
              if (event.key === "Home" && showResults && flat.length) {
                event.preventDefault();
                setActive(0);
                return;
              }
              if (event.key === "End" && showResults && flat.length) {
                event.preventDefault();
                setActive(flat.length - 1);
                return;
              }
              if (event.key === "Enter" && showResults && flat.length) {
                event.preventDefault();
                openItem(flat[active] || flat[0]);
              }
            }}
            placeholder="Search problems, people, or run a command…"
            aria-label="Search"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={showResults && flat.length > 0}
            aria-controls="v2-search-list"
            aria-activedescendant={
              showResults && flat.length ? `v2-search-row-${active}` : undefined
            }
          />
          {busy ? (
            <span className="v2-search__busy" aria-hidden="true">
              …
            </span>
          ) : null}
          <button
            type="button"
            className="v2-search__icon-button v2-search__close"
            aria-label="Close search"
            onClick={requestClose}
          >
            <X size={17} strokeWidth={1.7} />
          </button>
        </div>

        {renderFilters()}

        <div
          className="v2-search__body"
          id="v2-search-list"
          role={showResults ? "listbox" : undefined}
          aria-label={showResults ? "Search results" : undefined}
        >
          {showResults ? renderResults() : null}
          {!typedQuery && !browseQuery ? renderHistory() : null}
        </div>

      </div>
    </div>,
    document.body,
  );
}
