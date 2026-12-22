import { describe, it, expect } from 'vitest';
import { CHANGELOG_ENTRIES, CHANGELOG_TAGS } from '../data/changelog';
import { LATEST_UPDATES } from '../data/latestUpdates.js';
import { PUBLIC_PATHS, MODE, modeForPath } from '../utils/surfaceModes';
import { isMarketingPath } from '../utils/teamPaths';
import { footerLinks, footerColumns } from '../v2/public/PublicChrome.jsx';

describe('Changelog Data & Routing', () => {
  it('has valid, chronological changelog entries', () => {
    expect(Array.isArray(CHANGELOG_ENTRIES)).toBe(true);
    expect(CHANGELOG_ENTRIES.length).toBeGreaterThanOrEqual(1);

    let latestCount = 0;
    let prevDate = Infinity;

    for (const entry of CHANGELOG_ENTRIES) {
      expect(entry.week).toBeTruthy();
      expect(entry.summary).toBeTruthy();
      expect(Array.isArray(entry.highlights)).toBe(true);
      expect(entry.highlights.length).toBeGreaterThan(0);

      // Verify date formatting and descending order
      const timestamp = new Date(entry.date).getTime();
      expect(Number.isNaN(timestamp)).toBe(false);
      expect(timestamp).toBeLessThanOrEqual(prevDate);
      prevDate = timestamp;

      if (entry.isLatest) latestCount++;

      for (const h of entry.highlights) {
        expect(h.title).toBeTruthy();
        expect(h.badge).toBeTruthy();
        expect(h.description).toBeTruthy();
      }
    }

    expect(latestCount).toBe(1);
  });

  it('declares valid filter tags', () => {
    expect(Array.isArray(CHANGELOG_TAGS)).toBe(true);
    expect(CHANGELOG_TAGS.some((t) => t.id === 'all')).toBe(true);
  });

  it('keeps the account menu preview in sync with the latest highlights', () => {
    expect(LATEST_UPDATES).toEqual(
      CHANGELOG_ENTRIES[0].highlights.slice(0, 3).map((item) => item.title),
    );
  });

  it('exposes /changelog as a public marketing route in surfaceModes and teamPaths', () => {
    expect(PUBLIC_PATHS).toContain('/changelog');
    expect(modeForPath('/changelog')).toBe(MODE.PUBLIC);
    expect(isMarketingPath('/changelog')).toBe(true);
  });

  it('includes /changelog in public footer navigation', () => {
    const hasFooterLink = footerLinks.some((l) => l.href === '/changelog');
    expect(hasFooterLink).toBe(true);

    const hasColLink = footerColumns.some((col) =>
      col.links.some((l) => l.href === '/changelog')
    );
    expect(hasColLink).toBe(true);
  });
});
