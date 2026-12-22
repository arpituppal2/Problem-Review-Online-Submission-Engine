import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COLUMN_ORDER,
  STATEMENT_MIN_TRACK,
  authorName,
  buildColumnTemplate,
  clampColumnWidth,
  columnResizeEdge,
  fitColumnDefs,
  fitColumnWidths,
  fitTagCount,
  nextColumnSort,
  railBaselineTableWidth,
  reorderColumns,
  resizeColumnToPointer,
} from '../v2/pages/Inventory.jsx';

const DEFS = [
  { key: 'stage', width: 88, min: 64 },
  { key: 'author', width: 110, min: 88 },
  { key: 'code', width: 80, min: 68 },
  { key: 'stmt', width: 420, min: 200 },
  { key: 'rating', width: 96, min: 80 },
  { key: 'tags', width: 126, min: 84 },
  { key: 'date', width: 78, min: 64 },
];

const totalWidth = (widths) =>
  widths.reduce((sum, width) => sum + width, 0) + 12 * (widths.length - 1);

describe('Inventory column layout', () => {
  it('clamps widths to the column minimum and a sane maximum', () => {
    expect(clampColumnWidth(20, 84)).toBe(84);
    expect(clampColumnWidth(200, 84)).toBe(200);
    expect(clampColumnWidth(5000, 84)).toBe(900);
    expect(clampColumnWidth(undefined, 84)).toBe(84);
  });

  it('resizes a right-anchored column from its left edge', () => {
    // Dragging Tags' left boundary left grows Tags; Elo keeps its width and
    // the fluid Problem column gives up the space.
    expect(resizeColumnToPointer(126, 500, 420, 'start', 84)).toBe(206);
    expect(resizeColumnToPointer(126, 500, 580, 'start', 84)).toBe(84);
    // Left-anchored columns keep growing toward the right.
    expect(resizeColumnToPointer(126, 500, 580, 'end', 84)).toBe(206);
    // Elo, Tags and Date sit to the right of the fluid Problem track and are
    // grabbed by their left edge; Code stays a right-edge resize.
    expect(columnResizeEdge(DEFS, DEFS.findIndex((column) => column.key === 'rating'))).toBe('start');
    expect(columnResizeEdge(DEFS, DEFS.findIndex((column) => column.key === 'tags'))).toBe('start');
    expect(columnResizeEdge(DEFS, DEFS.findIndex((column) => column.key === 'code'))).toBe('end');
  });

  it('shows tags until the next chip and the +n counter no longer fit', () => {
    // Two chips need 132px; at 126px only the first chip plus +1 can show.
    expect(fitTagCount([73, 55], 126, 17)).toBe(1);
    expect(fitTagCount([73, 55], 200, 17)).toBe(2);
    expect(fitTagCount([73, 55], 100, 17)).toBe(1);
    // A very narrow column keeps the first tag and lets CSS truncate it.
    expect(fitTagCount([73, 55], 80, 17)).toBe(1);
    // Three chips on a wide track stop before adding the overflow count.
    expect(fitTagCount([100, 100, 100], 307, 17)).toBe(2);
    expect(fitTagCount([100, 100, 100], 500, 17)).toBe(3);
  });

  it('cycles column sort ascending, descending, then back to default', () => {
    expect(nextColumnSort('code', 'newest', 'desc')).toEqual({ field: 'code', order: 'asc' });
    expect(nextColumnSort('code', 'code', 'asc')).toEqual({ field: 'code', order: 'desc' });
    expect(nextColumnSort('code', 'code', 'desc')).toEqual({ field: 'newest', order: 'desc' });
  });

  it('moves a dragged column and keeps every key', () => {
    const order = ['stage', 'code', 'stmt', 'tags'];
    expect(reorderColumns(order, 'code', 'stage')).toEqual(['code', 'stage', 'stmt', 'tags']);
    expect(reorderColumns(order, 'tags', 'code')).toEqual(['stage', 'tags', 'code', 'stmt']);
    expect(reorderColumns(order, 'missing', 'code')).toEqual(order);
    expect(reorderColumns(order, 'code', 'missing')).toEqual(order);
  });

  it('puts author after stage in the default desk order', () => {
    expect(DEFAULT_COLUMN_ORDER).toEqual([
      'stage',
      'author',
      'code',
      'stmt',
      'rating',
      'tags',
      'date',
    ]);
  });

  it('shows a full author name when the record has one', () => {
    expect(authorName({ firstName: 'Akilan', lastName: 'Patel' })).toBe('Akilan Patel');
    expect(authorName({ name: 'Jordan Lee' })).toBe('Jordan Lee');
    expect(authorName({ firstName: 'Akilan' })).toBe('Akilan');
    expect(authorName({ initials: 'AP' })).toBe('AP');
    expect(authorName(null)).toBe('Author');
  });

  it('fits the visible columns into the width without crossing a minimum', () => {
    const defs = [DEFS[0], DEFS[1], DEFS[3], DEFS[6]];
    const fitted = fitColumnWidths(defs, {}, 520);

    expect(totalWidth(fitted)).toBeLessThanOrEqual(520);
    fitted.forEach((width, index) => expect(width).toBeGreaterThanOrEqual(defs[index].min));
    expect(fitted[2]).toBeGreaterThan(fitted[1]);
  });

  it('grows the problem column to fill the row instead of leaving it blank', () => {
    const defs = [DEFS[0], DEFS[3], DEFS[6]];
    const fitted = fitColumnWidths(defs, {}, 1000);
    const slack = 1000 - (88 + 420 + 78 + 12 * 2);

    expect(fitted[0]).toBe(88);
    expect(fitted[2]).toBe(78);
    expect(fitted[1]).toBe(420 + slack);
    expect(totalWidth(fitted)).toBe(1000);
  });

  it('contracts the widest column first and leaves the other tracks fixed', () => {
    // 998 preferred + 72 gaps = 1070; 950 leaves 120 to cut. Problem is the
    // widest track (420), so it alone gives up 120 and lands at 300.
    const fitted = fitColumnWidths(DEFS, {}, 950);

    expect(fitted).toEqual([88, 110, 80, 300, 96, 126, 78]);
    expect(totalWidth(fitted)).toBe(950);
  });

  it('lets Problem shrink to its sliver before any other column shares the loss', () => {
    // 800 leaves 270 to cut; Problem can give all of it (420 -> 150), which is
    // below its normal 200px minimum but above the 64px sliver floor.
    const fitted = fitColumnWidths(DEFS, {}, 800);

    expect(fitted).toEqual([88, 110, 80, 150, 96, 126, 78]);
    expect(totalWidth(fitted)).toBe(800);
    expect(fitted[3]).toBeGreaterThanOrEqual(STATEMENT_MIN_TRACK);
    [0, 1, 2, 4, 5, 6].forEach((index) => expect(fitted[index]).toBe(DEFS[index].width));
  });

  it('contracts more than one column only after the widest reaches its floor', () => {
    // 660 leaves 410 to cut: Problem gives 356 (420 -> 64 floor), Tags gives 42
    // (126 -> 84), then Author gives the last 12 (110 -> 98).
    const fitted = fitColumnWidths(DEFS, {}, 660);

    expect(fitted).toEqual([88, 98, 80, 64, 96, 84, 78]);
    expect(totalWidth(fitted)).toBe(660);
    expect(fitted[3]).toBe(STATEMENT_MIN_TRACK);
    [0, 1, 2, 4, 5, 6].forEach((index) => expect(fitted[index]).toBeGreaterThanOrEqual(DEFS[index].min));
  });

  it('keeps the same fixed tracks for the open and folded rail', () => {
    // At a 994px window the table budget is 674px open and 908px folded. The
    // template stays identical, so only the fluid Problem track changes size.
    const defs = DEFS.filter((column) => column.key !== 'date');
    const open = buildColumnTemplate(defs, {}, 674, 674);
    const folded = buildColumnTemplate(defs, {}, 908, 674);

    expect(open).toBe('88px 110px 80px minmax(114px, 1fr) 96px 126px');
    expect(folded).toBe(open);
  });

  it('shares a custom-width squeeze once, then keeps the folded tracks stable', () => {
    // A saved 300px Tags column cannot fit beside every other preferred track
    // when the rail is open (budget 674px). Problem hits its 64px sliver and
    // Tags gives the rest (300 -> 176). Folding the rail then only widens the
    // fluid Problem track; no other column jumps back to its saved width.
    const defs = DEFS.filter((column) => column.key !== 'date');
    const widths = { tags: 300 };
    const open = buildColumnTemplate(defs, widths, 674, 674);
    const folded = buildColumnTemplate(defs, widths, 908, 674);

    expect(open).toBe('88px 110px 80px minmax(64px, 1fr) 96px 176px');
    expect(folded).toBe(open);
  });

  it('makes the widest remaining track fluid when Problem is hidden', () => {
    const defs = DEFS.filter((column) => !['stmt', 'date'].includes(column.key));
    const open = buildColumnTemplate(defs, {}, 600, 600);
    const folded = buildColumnTemplate(defs, {}, 800, 600);

    expect(open).toBe('88px 110px 80px 96px minmax(178px, 1fr)');
    expect(folded).toBe(open);
  });

  it('keeps the column set stable when the rail folds', () => {
    // The open-rail baseline at a 994px window with the 244px rail: the table
    // is 706px wide. Folding the rail must not change this reference width.
    const baseline = railBaselineTableWidth({
      viewportWidth: 994,
      sideWidth: 244,
      framePad: 10,
      marginX: 32,
      borderX: 2,
    });
    expect(baseline).toBe(706);

    // At <=900px the list uses 10px side margins, so the baseline narrows too.
    expect(
      railBaselineTableWidth({
        viewportWidth: 860,
        sideWidth: 244,
        framePad: 10,
        marginX: 20,
        borderX: 2,
      })
    ).toBe(584);

    // On phones the rail overlays the panel, so the current table width is
    // already the layout width.
    expect(
      railBaselineTableWidth({
        viewportWidth: 560,
        sideWidth: 244,
        framePad: 10,
        marginX: 20,
        borderX: 2,
        overlay: true,
        currentWidth: 538,
      })
    ).toBe(538);
  });

  it('drops secondary columns only when the minimums no longer fit', () => {
    const keys = (width) => fitColumnDefs(DEFS, width).map((column) => column.key);

    expect(keys(1000)).toEqual(DEFAULT_COLUMN_ORDER);
    expect(keys(600)).toEqual(['stage', 'author', 'code', 'stmt', 'rating']);
    expect(keys(400)).toEqual(['stage', 'code', 'stmt']);
  });
});
