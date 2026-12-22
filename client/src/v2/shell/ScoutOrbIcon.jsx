import ThinkingOrb from '../scout/ThinkingOrb.jsx';

/* Scout's rail and command rows share the same still Thinking Orb mark. */
export default function ScoutOrbIcon({ size = 16 }) {
  return <ThinkingOrb state="idle" variant="default" size={size} className="v2-nav-orb" paused />;
}
