/**
 * The workspace rail's catalog. One list feeds the rail, its right-click menu
 * and Customize sidebar, so a page cannot exist in one surface and not the
 * others. `hidden: true` ships the page out of the rail while keeping it one
 * right-click away until the organizer pins it.
 */
import {
  Archive,
  Award,
  House,
  Inbox,
  Layers,
  Library,
  ListChecks,
  MessagesSquare,
  NotebookPen,
  SquarePen,
  Trophy,
  Upload,
  UserRound,
} from "lucide-react";
import ScoutOrbIcon from "./ScoutOrbIcon.jsx";

export const NAV_ITEMS = [
  { id: "home", to: "/home", end: true, icon: House, label: "Dashboard", group: null },
  { id: "inbox", to: "/inbox", icon: Inbox, label: "Inbox", group: null, badge: "inbox" },
  { id: "scout", to: "/scout", icon: ScoutOrbIcon, label: "Scout", group: null, badge: "scout" },
  {
    id: "profile",
    to: "/profile",
    icon: UserRound,
    label: "My profile",
    group: null,
    hidden: true,
  },
  {
    id: "import",
    to: "/import",
    icon: Upload,
    label: "Import problems",
    group: "Problems",
    hidden: true,
  },
  {
    id: "inventory",
    to: "/inventory",
    icon: Library,
    label: "Problem Inventory",
    group: "Problems",
  },
  { id: "write", to: "/write", icon: SquarePen, label: "Write Problem", group: "Problems" },
  {
    id: "drafts",
    to: "/drafts",
    icon: NotebookPen,
    label: "Drafts",
    group: "Problems",
  },
  {
    id: "review",
    to: "/review",
    icon: ListChecks,
    label: "Review Problems",
    group: "Problems",
    badge: "review",
  },
  { id: "exams", to: "/exams", icon: Layers, label: "Exams", group: "Exams" },
  { id: "archive", to: "/archive", end: true, icon: Archive, label: "Archive", group: "Team" },
  {
    id: "hall-of-fame",
    to: "/archive/hall-of-fame",
    end: true,
    icon: Award,
    label: "Hall of Fame",
    group: "Team",
    hidden: true,
  },
  { id: "leaderboard", to: "/leaderboard", icon: Trophy, label: "Leaderboard", group: "Team" },
  {
    id: "discussions",
    to: "/discussions",
    icon: MessagesSquare,
    label: "Discussions",
    group: "Team",
  },
];

/* Customize sidebar's first card. Everything else is workspace tooling. */
export const PERSONAL_NAV_IDS = ["home", "inbox", "profile"];

export function navVisibility(prefs, item) {
  const pref = prefs?.[item.id];
  if (pref === "always" || pref === "badged" || pref === "hidden") return pref;
  return item.hidden ? "hidden" : "always";
}
