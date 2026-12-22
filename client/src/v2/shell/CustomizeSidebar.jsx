import { useId, useRef } from "react";
import { ChevronDown, X } from "lucide-react";
import { useModal } from "../ui/useModal.js";
import { NAV_ITEMS, PERSONAL_NAV_IDS, navVisibility } from "./sidebarNav.js";
import { VISIBILITY_OPTIONS } from "./sidebarPrefs.js";
import "./sidebar-customize.css";

function sections(scoutAvailable) {
  const items = NAV_ITEMS.filter((item) => item.id !== "scout" || scoutAvailable);
  return [
    ["Personal", items.filter((item) => PERSONAL_NAV_IDS.includes(item.id))],
    ["Workspace", items.filter((item) => !PERSONAL_NAV_IDS.includes(item.id))],
  ];
}

/**
 * Linear's Customize sidebar, in PROSE's terms: every rail page in one list,
 * each with Always show / Show when badged / Don't show. Hiding a page never
 * makes it unreachable — it stays in the rail's right-click menu.
 */
export default function CustomizeSidebar({ open, scoutAvailable = false, visibility, onChange, onClose }) {
  const panelRef = useRef(null);
  const titleId = useId();
  useModal({ open, onClose, panelRef });

  if (!open) return null;

  return (
    <div
      className="v2-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="v2-customize"
      >
        <div className="v2-customize__head">
          <h2 id={titleId}>Customize sidebar</h2>
          <button
            type="button"
            className="ib v2-customize__close"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={15} strokeWidth={1.7} />
          </button>
        </div>
        {sections(scoutAvailable).map(([title, items]) => (
          <section className="v2-customize__sec" key={title}>
            <h3>{title}</h3>
            <div className="v2-customize__list">
              {items.map((item) => {
                const Icon = item.icon;
                const value = navVisibility(visibility, item);
                return (
                  <div
                    key={item.id}
                    className={`v2-customize__row${value === "hidden" ? " is-hidden" : ""}`}
                  >
                    <Icon size={15} strokeWidth={1.55} aria-hidden="true" />
                    <span className="v2-customize__label">{item.label}</span>
                    <span className="v2-customize__pick">
                      <select
                        aria-label={`${item.label} visibility`}
                        value={value}
                        onChange={(event) => onChange(item.id, event.target.value)}
                      >
                        {VISIBILITY_OPTIONS.map((option) => (
                          <option key={option.id} value={option.id}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                      <ChevronDown size={13} strokeWidth={1.7} aria-hidden="true" />
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
