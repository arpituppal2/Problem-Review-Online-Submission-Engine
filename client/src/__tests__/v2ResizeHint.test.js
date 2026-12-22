import { describe, expect, it } from 'vitest';
import { resizeHintTop } from '../v2/shell/sidebarPrefs.js';

const rail = { top: 0, height: 1000 };
const panel = { top: 10, bottom: 962 };

describe('resize hint position', () => {
  it('centres the 400px segment on the pointer', () => {
    // Segment height is 40% of the 1000px rail; the middle keeps it centred.
    expect(resizeHintTop(250, rail)).toBe(50);
    expect(resizeHintTop(500, rail)).toBe(300);
    expect(resizeHintTop(800, rail)).toBe(600);
  });

  it('keeps the segment inside the rail at the top edge', () => {
    expect(resizeHintTop(0, rail)).toBe(0);
    expect(resizeHintTop(100, rail)).toBe(0);
    expect(resizeHintTop(200, rail)).toBe(0);
  });

  it('keeps the segment inside the rail at the bottom edge', () => {
    expect(resizeHintTop(800, rail)).toBe(600);
    expect(resizeHintTop(1000, rail)).toBe(600);
  });

  it('is offset by the rail top and tolerates a missing box', () => {
    expect(resizeHintTop(300, { top: 100, height: 1000 })).toBe(0);
    expect(resizeHintTop(500, { top: 100, height: 1000 })).toBe(200);
    expect(resizeHintTop(300, null)).toBeNull();
  });

  it('stops at the panel edges instead of running into the frame or status bar', () => {
    // At the top the segment starts on the panel frame, never above it.
    expect(resizeHintTop(0, rail, panel)).toBe(10);
    expect(resizeHintTop(100, rail, panel)).toBe(10);
    // At the bottom it ends on the panel frame (962), above the status bar.
    expect(resizeHintTop(1000, rail, panel)).toBe(562);
    // In the middle it stays pointer-centred.
    expect(resizeHintTop(500, rail, panel)).toBe(300);
  });

  it('stays inside a peek sheet that begins below the header', () => {
    const peek = { top: 46, height: 954 };
    // 40% of 954 is 381.6px; the top of the sheet is the earliest start
    // because the panel frame sits above the sheet's top edge.
    expect(resizeHintTop(50, peek, panel)).toBe(0);
    // The bottom stops at the panel bottom (962 -> 534.4 into the sheet).
    expect(resizeHintTop(800, peek, panel)).toBe(Math.round(962 - 46 - 954 * 0.4));
  });
});
