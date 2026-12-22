import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Search, MessageCircle, ChevronDown, ChevronLeft, Palette, UserRound, Bell, Inbox, Building2, Users, ShieldCheck, MessageSquare, CreditCard, LifeBuoy, SlidersHorizontal, Lock, Shield, Maximize2, Minimize2, Tag } from "lucide-react";
import api from "../../utils/api.js";
import { setUnreadCount, useUnreadCount } from "../../utils/unreadCount.js";
import { NAV_ITEMS, navVisibility } from "./sidebarNav.js";
import ScoutOrbIcon from "./ScoutOrbIcon.jsx";
import CustomizeSidebar from "./CustomizeSidebar.jsx";
import { readSideVisibility, storeSideVisibility } from "./sidebarPrefs.js";
import "./sidebar-customize.css";
import { scoutEnabledForUser, scoutUiEnabled } from "../../utils/scoutPrefs.js";
import { prefetchRoute } from "../routePrefetch.js";
import { beginRouteHold, cancelRouteHold, warmRouteData } from "../authPreload.js";
import AccountMenu from "./AccountMenu.jsx";
import { useFullscreen } from "../../utils/useFullscreen.js";

/* Settings uses a dedicated rail mode instead of the workspace navigation.
   Every label here resolves to a section Settings.jsx actually renders. */
const settingsGroups = (showScout) => [
  {
    title: "Personal",
    items: [
      { label: "Appearance", section: "Appearance", icon: Palette },
      { label: "Profile", section: "Profile", icon: UserRound },
      { label: "Inbox", section: "Inbox", icon: Inbox },
      { label: "Security & access", section: "Security & access", icon: Lock },
      { label: "Notifications", section: "Notifications", icon: Bell },
      ...(showScout ? [{ label: "Scout", section: "Scout", icon: ScoutOrbIcon }] : []),
    ],
  },
  {
    title: "Workspace",
    items: [
      { label: "General", section: "Workspace", icon: Building2 },
      { label: "Tags", section: "Tags", icon: Tag },
      { label: "Members", section: "Members", icon: Users },
      { label: "Permissions", section: "Roles", icon: ShieldCheck },
      { label: "Workspace security", section: "Workspace security", icon: Shield },
      { label: "Integrations", section: "Integrations", icon: MessageSquare },
    ],
  },
  {
    title: "System",
    items: [
      { label: "Plan & Billing", section: "Billing", icon: CreditCard },
      { label: "Get Help", section: "Get Help", icon: LifeBuoy },
    ],
  },
];

function SettingsRail({ current, onChoose, collapsed = false, showScout = false }) {
  return (
    <div className="v2-settings-rail">
      {settingsGroups(showScout).map((group) => (
        <div key={group.title}>
          <div className="v2-grp">{group.title}</div>
          {group.items.map(({ label, section, icon: Icon }) => (
            <button
              key={section}
              type="button"
              className={`v2-it${current === section ? " on" : ""}`}
              title={collapsed ? label : undefined}
              aria-label={label}
              aria-current={current === section ? "page" : undefined}
              onClick={() => onChoose?.(section)}
            >
              <Icon size={16} strokeWidth={1.5} />
              <span className="v2-it__lab">{label}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

const UNGROUPED = "Workspace";

const GROUPS_KEY = "prose:v2-nav-groups";

function readClosedGroups() {
  try {
    const raw = JSON.parse(localStorage.getItem(GROUPS_KEY) || "[]");
    return Array.isArray(raw) ? raw.filter((g) => typeof g === "string") : [];
  } catch {
    return [];
  }
}

function Item({ to, icon: Icon, label, end, count, dot, active = false, collapsed = false, onActivate }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [holding, setHolding] = useState(false);
  const dataWarmTimer = useRef(null);
  const cancelDataWarm = () => {
    if (dataWarmTimer.current) {
      window.clearTimeout(dataWarmTimer.current);
      dataWarmTimer.current = null;
    }
  };
  const warm = () => {
    prefetchRoute(to);
    if (dataWarmTimer.current) return;
    /* Wait out the pointer crossing the rail, then warm the same reads the
       destination will make. The shared cache and in-flight de-duplication
       turn the click into a join rather than a second request. */
    dataWarmTimer.current = window.setTimeout(() => {
      dataWarmTimer.current = null;
      warmRouteData(to);
    }, 120);
  };
  useEffect(() => () => {
    if (dataWarmTimer.current) window.clearTimeout(dataWarmTimer.current);
  }, []);

  /* The rail is the app's tab bar: keep the destination's old page visible
     until its chunk and primary reads have settled, then swap in one frame.
     Warm work that started on hover is joined, not repeated; the empty old
     screen is never replaced by a half-loaded new one. Modified clicks keep
     the browser's normal new-tab behavior. */
  const open = (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    onActivate?.();
    /* Re-clicking the current tab is a no-op, but it should also cancel any
       other rail click that is still waiting to take the reader away. */
    if (pathname === to) {
      cancelRouteHold();
      return;
    }
    event.preventDefault();
    cancelDataWarm();
    setHolding(true);
    beginRouteHold(to).then((current) => {
      setHolding(false);
      if (current) navigate(to);
    });
  };

  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) => `v2-it${isActive || active ? " on" : ""}`}
      title={collapsed ? label : undefined}
      aria-label={label}
      aria-busy={holding || undefined}
      onClick={open}
      onMouseEnter={warm}
      onMouseLeave={cancelDataWarm}
      onFocus={warm}
      onBlur={cancelDataWarm}
      onTouchStart={warm}
    >
      <Icon size={16} strokeWidth={1.5} />
      <span className="v2-it__lab">{label}</span>
      {dot ? <i className="dot" /> : null}
      {count != null && count > 0 ? <span className="n">{count}</span> : null}
    </NavLink>
  );
}

export default function Sidebar({
  sideRef,
  user,
  isDemo = false,
  collapsed = false,
  chatUnread = 0,
  scoutUnread = false,
  onScoutSeen,
  onSearch,
}) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const settingsSurface = pathname === "/settings";
  const [searchParams, setSearchParams] = useSearchParams();
  const settingsSection = searchParams.get("section") || "Appearance";
  const name =
    user?.name ||
    [user?.firstName, user?.lastName].filter(Boolean).join(" ").trim() ||
    "Member";
  const workspaceName =
    user?.organization?.name ||
    user?.activeOrganization?.name ||
    (isDemo ? "Riverside Open" : "Workspace");

  const { isFullscreen, toggleFullscreen } = useFullscreen();

  const [reviewCount, setReviewCount] = useState(null);
  /* The Inbox page writes the same store when it marks a notification read, so
     the rail's dot follows that write instead of keeping its mount-time guess. */
  const inboxUnread = useUnreadCount();
  const [closedGroups, setClosedGroups] = useState(readClosedGroups);
  const [visibility, setVisibility] = useState(readSideVisibility);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [menu, setMenu] = useState(null);
  const menuRef = useRef(null);

  useEffect(() => {
    cancelRouteHold();
  }, [pathname]);

  const toggleGroup = (group) => {
    setClosedGroups((current) => {
      const next = current.includes(group)
        ? current.filter((g) => g !== group)
        : [...current, group];
      try {
        localStorage.setItem(GROUPS_KEY, JSON.stringify(next));
      } catch {
        /* storage can be unavailable */
      }
      return next;
    });
  };

  useEffect(() => {
    if (!user) return undefined;
    let cancelled = false;
    (async () => {
      const [review, notes] = await Promise.allSettled([
        api.get("/feedback/reviewable"),
        api.get("/user/notifications", { params: { limit: 20, unread: true } }),
      ]);
      if (cancelled) return;
      if (review.status === "fulfilled") {
        const list = Array.isArray(review.value.data)
          ? review.value.data
          : Array.isArray(review.value.data?.problems)
            ? review.value.data.problems
            : [];
        setReviewCount(list.length);
      }
      if (notes.status === "fulfilled") {
        const raw = notes.value.data;
        const arr = Array.isArray(raw)
          ? raw
          : Array.isArray(raw?.notifications)
            ? raw.notifications
            : [];
        const reportedUnread = Number(raw?.unreadCount);
        setUnreadCount(
          Number.isFinite(reportedUnread)
            ? reportedUnread
            : arr.filter((notice) => !notice.isRead).length,
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  const chooseSettings = (section) => {
    setSearchParams({ section }, { replace: false });
  };

  /* A right-click menu is modal-ish: click elsewhere, Escape, resize or a
     scroll dismisses it without stealing the rail's pointer behaviour. */
  useEffect(() => {
    if (!menu) return undefined;
    const onDown = (event) => {
      if (menuRef.current?.contains(event.target)) return;
      setMenu(null);
    };
    const onKey = (event) => {
      if (event.key === "Escape") setMenu(null);
    };
    const close = () => setMenu(null);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown, { passive: true });
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu]);

  /* The rail is either the workspace navigation or the settings catalog.
     Contextual queues (an exam outline, a fix queue) render inside main.panel
     as sub-rails — opening an exam or a problem must never wipe the workspace
     navigation. Width never depends on which mode is showing. */
  const railMode = settingsSurface ? "settings" : "nav";

  const badgeFor = (item) => {
    if (item.badge === "inbox") return inboxUnread > 0;
    if (item.badge === "scout") return Boolean(scoutUnread);
    if (item.badge === "review") return (reviewCount || 0) > 0;
    return null;
  };

  const isManagerOrAdmin = Boolean(
    user?.isAdmin ||
    user?.isDirector ||
    user?.ownerMode ||
    user?.role === "director" ||
    user?.role === "prose_manager" ||
    user?.role === "admin"
  );

  const scoutAvailable = scoutEnabledForUser(user);
  const scoutSettingsAvailable = scoutUiEnabled() && Boolean(user);
  const availableItems = NAV_ITEMS.filter((item) => item.id !== "scout" || scoutAvailable);
  const railItems = availableItems.filter((item) => {
    if (item.adminOnly && !isManagerOrAdmin) return false;
    const pref = navVisibility(visibility, item);
    if (pref === "always") return true;
    if (pref === "hidden") return false;
    return Boolean(badgeFor(item));
  });

  /* One container per section gives each group a single height track to
     animate. Ungrouped routes (Dashboard, Inbox) lead the first section. */
  const sections = railItems.reduce((acc, item) => {
    const key = item.group || UNGROUPED;
    const last = acc[acc.length - 1];
    if (!last || last.key !== key) acc.push({ key, items: [item] });
    else last.items.push(item);
    return acc;
  }, []);

  const hiddenItems = availableItems.filter((item) => !railItems.includes(item));

  const setItemVisibility = (id, value) => {
    setVisibility((current) => {
      const next = { ...current, [id]: value };
      storeSideVisibility(next);
      return next;
    });
  };


  return (
    <aside
      className="v2-side"
      ref={sideRef}
      aria-label="Workspace"
      onContextMenu={(event) => {
        event.preventDefault();
        setMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      <div className="v2-brand">
        <Link to="/home" className="v2-brand__name" title={workspaceName}>
          {workspaceName}
        </Link>
        <span className="v2-brand__acts">
          <button
            type="button"
            className="ib v2-brand__search"
            aria-label="Search"
            onClick={() => onSearch?.()}
          >
            <Search size={15} strokeWidth={1.5} />
          </button>
        </span>
      </div>

      {railMode === "settings" ? (
        <div className="v2-settings-rail-head">
          <Link to="/home" className="v2-drill-back v2-settings-back">
            <ChevronLeft size={16} strokeWidth={1.8} />
            <span>Back to workspace</span>
          </Link>
        </div>
      ) : null}

      <div className="v2-sidebar-search-row">
        <button
          type="button"
          className="v2-sidebar-search-bar"
          aria-label="Search"
          onClick={() => onSearch?.()}
        >
          <Search size={16} strokeWidth={1.5} aria-hidden="true" />
          <span className="v2-sidebar-search-label">Search...</span>
        </button>
      </div>

      <nav className="v2-nav">
        {railMode === "settings" ? (
          <SettingsRail
            current={settingsSection}
            onChoose={chooseSettings}
            collapsed={collapsed}
            showScout={scoutSettingsAvailable}
          />
        ) : (
          sections.map((section) => {
            const grouped = section.key !== UNGROUPED;
            const closed = grouped && closedGroups.includes(section.key);
            return (
              <div className="v2-nav-sec" key={section.key}>
                {grouped ? (
                  <button
                    type="button"
                    className={`v2-grp v2-it__lab${closed ? " closed" : ""}`}
                    aria-expanded={!closed}
                    onClick={() => toggleGroup(section.key)}
                  >
                    {section.key}
                    <ChevronDown size={14} strokeWidth={1.6} />
                  </button>
                ) : null}
                <div
                  className={`v2-grp-body${closed ? " is-closed" : ""}`}
                  aria-hidden={closed || undefined}
                >
                  <div className="v2-grp-body__in">
                    {section.items.map((item) => (
                      <Item
                        key={item.id}
                        to={item.to}
                        end={item.end}
                        icon={item.icon}
                        label={item.label}
                        collapsed={collapsed}
                        dot={item.badge === "inbox" ? inboxUnread > 0 : item.badge === "scout" ? Boolean(scoutUnread) : false}
                        onActivate={item.id === "scout" ? onScoutSeen : undefined}
                      />
                    ))}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </nav>

      <div className="v2-foot">
        <div className="v2-chat-row">
          <button
            type="button"
            className={`v2-it v2-chat-btn${chatUnread > 0 ? " has-unread" : ""}`}
            onClick={() => {
              window.dispatchEvent(new CustomEvent("prose:toggle-chat"));
            }}
            title="Live chat"
            aria-label="Live chat"
          >
            <MessageCircle size={16} strokeWidth={1.5} />
            <span className="v2-it__lab">Live Chat</span>
            {chatUnread > 0 ? <span className="n">{chatUnread}</span> : null}
          </button>
          <button
            type="button"
            className="v2-fullscreen-btn"
            onClick={toggleFullscreen}
            title={isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
            aria-label={isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
          >
            {isFullscreen ? (
              <Minimize2 size={14} strokeWidth={1.6} />
            ) : (
              <Maximize2 size={14} strokeWidth={1.6} />
            )}
          </button>
        </div>
        <div className="v2-foot-row">
          <AccountMenu name={name} />
        </div>
      </div>

      {menu
        ? createPortal(
            <div
              ref={menuRef}
              className="v2-menu v2-side-menu"
              role="menu"
              aria-label="Sidebar actions"
              style={{
                left: Math.max(8, Math.min(menu.x, window.innerWidth - 234)),
                top: Math.max(8, Math.min(menu.y, window.innerHeight - 250)),
              }}
            >
              {hiddenItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitem"
                    className="v2-menu__mi"
                    onClick={() => {
                      setMenu(null);
                      beginRouteHold(item.to).then((current) => {
                        if (current) navigate(item.to);
                      });
                    }}
                  >
                    <Icon size={14} strokeWidth={1.55} />
                    {item.label}
                  </button>
                );
              })}
              {hiddenItems.length ? <hr /> : null}
              <button
                type="button"
                role="menuitem"
                className="v2-menu__mi"
                onClick={() => {
                  setMenu(null);
                  setCustomizeOpen(true);
                }}
              >
                <SlidersHorizontal size={14} strokeWidth={1.55} />
                Customize sidebar
              </button>
            </div>,
            document.body,
          )
        : null}

      {customizeOpen
        ? createPortal(
            <CustomizeSidebar
              open={customizeOpen}
              scoutAvailable={scoutAvailable}
              visibility={visibility}
              onChange={setItemVisibility}
              onClose={() => setCustomizeOpen(false)}
            />,
            document.body,
          )
        : null}
    </aside>
  );
}
