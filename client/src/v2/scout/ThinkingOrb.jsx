import { Orb } from '@yogesharc/thinking-orbs';

/**
 * Thinking Orbs wrapper. jsdom and a few older browsers have no matchMedia;
 * the library calls it during mount, so the fallback draws the same quiet
 * dot with the same accessible label there instead of crashing the page.
 */
export default function ThinkingOrb(props) {
  const safe = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && typeof window.IntersectionObserver === 'function';
  if (!safe) {
    const size = props.size || 20;
    return (
      <span className={['v2-thinking-orb-fallback', props.className].filter(Boolean).join(' ')} role="img" aria-label={props.label || 'Thinking'}
        style={{ width: size, height: size, display: 'inline-block', borderRadius: '50%',
          border: '1.5px solid currentColor', opacity: 0.55, flex: 'none' }} />
    );
  }
  return <Orb {...props} />;
}
