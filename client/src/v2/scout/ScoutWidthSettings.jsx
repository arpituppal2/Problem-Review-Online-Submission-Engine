import { useEffect, useState } from 'react';
import {
  SCOUT_CHAT_WIDTH_EVENT,
  SCOUT_CHAT_WIDTH_KEY,
  SCOUT_CHAT_WIDTH_OPTIONS,
  applyScoutChatWidth,
  getScoutChatWidth,
  setScoutChatWidth,
} from '../scoutChatWidth.js';

/**
 * Settings → Scout: choose the Scout chat width.
 *
 * The three choices map to CSS width variables for the floating dock and the
 * full Scout page. Normal keeps the existing width. The choice saves in this
 * browser and applies at once to any open Scout chat.
 */
export default function ScoutWidthSettings() {
  const [width, setWidth] = useState(() => getScoutChatWidth());

  useEffect(() => {
    const sync = () => setWidth(getScoutChatWidth());
    const handleStorage = (event) => {
      if (event.key && event.key !== SCOUT_CHAT_WIDTH_KEY) return;
      const next = getScoutChatWidth();
      applyScoutChatWidth(next);
      setWidth(next);
    };
    window.addEventListener(SCOUT_CHAT_WIDTH_EVENT, sync);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(SCOUT_CHAT_WIDTH_EVENT, sync);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const choose = (value) => {
    if (value === width) return;
    setWidth(setScoutChatWidth(value));
  };

  return (
    <section className="v2-scout-card v2-scout-width-card" aria-labelledby="v2-scout-width-title">
      <div className="v2-scout-card__body v2-scout-width-row">
        <div className="v2-scout-toggle-copy">
          <b id="v2-scout-width-title">Scout chat width</b>
          <p>
            Choose how wide Scout opens. This changes the floating chat window and the full
            Scout page; phones always use the full screen.
          </p>
        </div>
        <div
          className="v2-scout-width-options"
          role="group"
          aria-labelledby="v2-scout-width-title"
        >
          {SCOUT_CHAT_WIDTH_OPTIONS.map((option) => {
            const selected = width === option.value;
            return (
              <button
                key={option.value}
                type="button"
                className={`v2-scout-width-option${selected ? ' on' : ''}`}
                aria-pressed={selected}
                onClick={() => choose(option.value)}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
