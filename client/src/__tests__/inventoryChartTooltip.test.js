import { describe, expect, it } from 'vitest';
import { placeChartTooltip } from '../v2/pages/Inventory.jsx';

describe('history chart tooltip placement', () => {
  it('places the card above the chart when there is room', () => {
    expect(
      placeChartTooltip({
        pointerX: 500,
        chartTop: 400,
        chartBottom: 560,
        viewportWidth: 1200,
      })
    ).toEqual({ left: 500, top: 392, placement: 'above' });
  });

  it('places it below the chart when the chart sits near the top', () => {
    expect(
      placeChartTooltip({
        pointerX: 500,
        chartTop: 120,
        chartBottom: 280,
        viewportWidth: 1200,
      })
    ).toEqual({ left: 500, top: 288, placement: 'below' });
  });

  it('keeps the card inside the viewport at either edge', () => {
    const base = { chartTop: 400, chartBottom: 560, viewportWidth: 1200 };
    expect(placeChartTooltip({ ...base, pointerX: 10 }).left).toBe(120);
    expect(placeChartTooltip({ ...base, pointerX: 1190 }).left).toBe(1080);
  });
});
