// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  HOME_SECTION_IDS,
  defaultHomeSections,
  isDefaultOrder,
  loadHomeSections,
  moveHomeSection,
  normalizeHomeSections,
  reorderHomeSection,
  saveHomeSections,
} from '../v2/lib/homeSections.js';

function memoryStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
}

beforeEach(() => {
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: memoryStorage(),
  });
});

describe('home section preferences', () => {
  it('starts with all six sections in the shipped order and nothing hidden', () => {
    expect(defaultHomeSections()).toEqual({ order: HOME_SECTION_IDS, hidden: [] });
    expect(isDefaultOrder(defaultHomeSections())).toBe(true);
  });

  it('restores missing ids and drops unknown ones', () => {
    const value = normalizeHomeSections({ order: ['drafts', 'nope', 'drafts'], hidden: ['activity', 'nope'] });
    expect(value.order).toEqual([
      'drafts',
      'review',
      'feedback',
      'projects',
      'activity',
      'history',
    ]);
    expect(value.order).toHaveLength(6);
    expect(value.hidden).toEqual(['activity']);
  });

  it('moves a section one place and stops at the ends', () => {
    const up = moveHomeSection(defaultHomeSections(), 'drafts', -1);
    expect(up.order).toEqual([
      'review',
      'drafts',
      'feedback',
      'projects',
      'activity',
      'history',
    ]);
    expect(moveHomeSection(defaultHomeSections(), 'review', -1).order).toEqual(HOME_SECTION_IDS);
    expect(moveHomeSection(defaultHomeSections(), 'history', 1).order).toEqual(HOME_SECTION_IDS);
    expect(isDefaultOrder(up)).toBe(false);
  });

  it('moves a section beside a drag target', () => {
    expect(reorderHomeSection(defaultHomeSections(), 'drafts', 'review').order).toEqual([
      'drafts',
      'review',
      'feedback',
      'projects',
      'activity',
      'history',
    ]);
    expect(reorderHomeSection(defaultHomeSections(), 'drafts', 'review', true).order).toEqual([
      'review',
      'drafts',
      'feedback',
      'projects',
      'activity',
      'history',
    ]);
    expect(reorderHomeSection(defaultHomeSections(), 'review', 'review').order).toEqual(
      HOME_SECTION_IDS
    );
  });

  it('persists per user and survives blocked storage', () => {
    saveHomeSections('u1', {
      order: ['projects', 'review', 'feedback', 'drafts', 'activity'],
      hidden: ['drafts'],
    });
    expect(loadHomeSections('u1')).toEqual({
      order: ['projects', 'review', 'feedback', 'drafts', 'activity', 'history'],
      hidden: ['drafts'],
    });
    expect(loadHomeSections('u2')).toEqual(defaultHomeSections());

    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem() {
          throw new Error('blocked');
        },
        setItem() {
          throw new Error('blocked');
        },
      },
    });
    expect(loadHomeSections('u1')).toEqual(defaultHomeSections());
    expect(() => saveHomeSections('u1', defaultHomeSections())).not.toThrow();
  });
});
