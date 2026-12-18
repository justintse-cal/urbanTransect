import { describe, expect, it } from "vitest";
import { computeLstAxisRange } from "../src/lib/chartScale";
import type { TransectPointResult } from "../src/types";

function point(
  median: number | null,
  min: number | null = median,
  max: number | null = median,
): TransectPointResult {
  return {
    index: 0,
    lon: 0,
    lat: 0,
    distanceM: 0,
    ndvi: { min: null, median: null, max: null },
    lstCelsius: { min, median, max },
  };
}

describe("computeLstAxisRange", () => {
  it("fits the median profile and ignores extreme min/max outliers", () => {
    const range = computeLstAxisRange([
      point(22, -60, 50),
      point(28, 18, 55),
      point(34, -60, 60),
    ]);
    expect(range.min).toBeLessThan(22);
    expect(range.max).toBeGreaterThan(34);
    expect(range.min).toBeGreaterThanOrEqual(15);
    expect(range.max).toBeLessThanOrEqual(40);
  });

  it("returns a fallback range when no LST medians exist", () => {
    expect(computeLstAxisRange([])).toEqual({ min: 0, max: 40 });
    expect(computeLstAxisRange([point(null)])).toEqual({ min: 0, max: 40 });
  });
});
