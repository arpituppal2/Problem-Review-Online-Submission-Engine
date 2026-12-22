import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useModal } from "../ui/useModal.js";

/**
 * Keyboard shortcuts sheet (PROSE-V2-PLAN §6.8).
 * Opened by `?`, or by Help → Keyboard shortcuts (`prose:open-shortcuts`).
 */

const GROUPS = [
  {
    title: "Omni-Search",
    rows: [
      ["⌘K", "Search problems, run commands, and jump to pages"],
    ],
  },
  {
    title: "Navigation",
    rows: [
      ["[", "Toggle the sidebar"],
      ["⌘B", "Toggle the sidebar"],
    ],
  },
];

export default function Shortcuts() {
  const [open, setOpen] = useState(false);
  const panelRef = useRef(null);
  const requestClose = useModal({
    open,
    onClose: () => setOpen(false),
    panelRef,
  });

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener("prose:open-shortcuts", onOpen);
    return () => window.removeEventListener("prose:open-shortcuts", onOpen);
  }, []);

  if (!open) return null;

  return createPortal(
    <div
      className="v2-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <div
        ref={panelRef}
        className="v2-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="v2-sheet__head">
          <b>Keyboard shortcuts</b>
          <button
            type="button"
            className="ghost"
            onClick={requestClose}
          >
            Close
          </button>
        </div>
        <div className="v2-sheet__body">
          {GROUPS.map((group) => (
            <section key={group.title}>
              <div className="v2-sheet__grp">{group.title}</div>
              {group.rows.map(([keys, label]) => (
                <div key={keys} className="v2-sheet__row">
                  <span>{label}</span>
                  <kbd>{keys}</kbd>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
