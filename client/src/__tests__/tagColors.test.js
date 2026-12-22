import { describe, expect, it } from 'vitest';
import {
  TAG_COLOR_OPTIONS,
  normalizeHex,
  resolveTagColor,
  saveableTagColors,
  tagColorOption,
} from '../v2/domain/tagColors.js';

const colorIds = TAG_COLOR_OPTIONS.map((option) => option.id);

describe('Tag colors', () => {
  it('keeps the seeded problem topics on their familiar colors', () => {
    expect(resolveTagColor('Algebra')).toBe('algebra');
    expect(resolveTagColor('Geometry')).toBe('geometry');
    expect(resolveTagColor('Number Theory')).toBe('number-theory');
    expect(resolveTagColor('Combinatorics')).toBe('combinatorics');
    expect(resolveTagColor('Proof')).toBe('proof');
    expect(resolveTagColor('Puzzle')).toBe('puzzle');
  });

  it('lets an admin color override the default, and ignores invalid values', () => {
    expect(resolveTagColor('Algebra', { Algebra: 'geometry' })).toBe('geometry');
    expect(resolveTagColor('Algebra', { Algebra: 'not-a-color' })).toBe('algebra');
  });

  it('accepts a custom hex and derives a matching chip', () => {
    expect(normalizeHex('2F6BFF')).toBe('#2f6bff');
    expect(normalizeHex('#abc')).toBe('#aabbcc');
    expect(normalizeHex('not-a-color')).toBeNull();
    expect(resolveTagColor('Algebra', { Algebra: '#2f6bff' })).toBe('#2f6bff');
    expect(resolveTagColor('Algebra', { Algebra: '#abc' })).toBe('#aabbcc');
    expect(resolveTagColor('Algebra', { Algebra: '#12x' })).toBe('algebra');

    const option = tagColorOption('#2f6bff');
    expect(option.label).toBe('Custom');
    expect(option.swatch).toBe('#2f6bff');
    expect(option.bg).toBe('rgba(47, 107, 255, 0.1)');
    expect(option.ink).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('gives an unknown tag a stable color from the palette', () => {
    const first = resolveTagColor('Probability');
    expect(colorIds).toContain(first);
    expect(first).toBe('algebra');
    expect(resolveTagColor('Probability')).toBe(first);
    expect(resolveTagColor('Logic')).toBe('combinatorics');
  });

  it('saves a complete explicit map for every catalog tag', () => {
    const saved = saveableTagColors(
      ['Algebra', 'Logic'],
      { Algebra: 'puzzle', Logic: 'teal' }
    );

    expect(saved).toEqual({
      Algebra: 'puzzle',
      Logic: resolveTagColor('Logic'),
    });
    expect(Object.keys(saved)).toHaveLength(2);

    expect(
      saveableTagColors(['Algebra', 'Logic'], { Algebra: '#2F6BFF', Logic: 'teal' }).Algebra
    ).toBe('#2f6bff');
  });
});
