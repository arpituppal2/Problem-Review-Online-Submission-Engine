// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  ORB_CROSSFADE_AT_MS,
  ORB_CROSSFADE_MS,
  ORB_FLIGHT_MS,
  orbFlightAnimation,
} from '../v2/scout/ScoutChat.jsx';

const scoutCss = readFileSync('src/v2/styles/scout.css', 'utf8');

describe('Scout hero orb transition', () => {
  it('shrinks across the full flight with a smooth curve and keeps the orb visible until the target', () => {
    const scale = 28 / 480;
    const flight = orbFlightAnimation(-120, -80, scale);
    expect(ORB_FLIGHT_MS).toBeGreaterThanOrEqual(600);
    expect(flight.options.duration).toBe(ORB_FLIGHT_MS);
    expect(flight.options.easing).toBe('linear');

    const [start, arrive, end] = flight.keyframes;
    expect(start.transform).toBe('translate(0px, 0px) scale(1)');
    expect(start.opacity).toBe(1);
    // No strong early ease-out that collapses the orb in the first 100ms.
    expect(start.easing).toBe('cubic-bezier(0.33, 0, 0.2, 1)');
    expect(arrive.transform).toBe(`translate(-120px, -80px) scale(${scale})`);
    expect(arrive.opacity).toBe(1);
    expect(arrive.offset).toBeCloseTo(ORB_CROSSFADE_AT_MS / ORB_FLIGHT_MS, 5);
    expect(end.opacity).toBe(0);
    expect(end.transform).toBe(arrive.transform);
    expect(ORB_FLIGHT_MS - ORB_CROSSFADE_AT_MS).toBe(ORB_CROSSFADE_MS);
    expect(ORB_CROSSFADE_MS).toBeGreaterThanOrEqual(100);
  });

  it('crossfades the real thinking orb in while the flight fades out', () => {
    const orb = scoutCss.match(/\.scout-thinking-orb\s*\{[^}]*\}/)?.[0] || '';
    expect(orb).toMatch(/transition:\s*opacity\s+150ms\s+ease/);
    expect(scoutCss).toMatch(
      /data-orb-arriving='1'[^}]*\.scout-thinking-orb\s*\{[^}]*opacity:\s*0/
    );
    expect(scoutCss).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.scout-thinking-orb\s*\{[^}]*transition:\s*none/s
    );
  });
});
