import { describe, expect, it } from "vitest";
import {
  computeLstAxisRange,
  computeNdviAxisRange,
} from "../src/lib/chartScale";
import type { Stat, TransectPointResult } from "../src/types";

const EMPTY: Stat = { mean: null, sd: null };

function point(
  ndvi: Stat = EMPTY,
  lstCelsius: Stat = EMPTY,
): TransectPointResult {
  return {
    index: 0,
    lon: 0,
    lat: 0,
    distanceM: 0,
    ndvi,
    lstCelsius,
  };
}

describe("computeLstAxisRange", () => {
  it("fits the mean line and its ± 1 SD bounds", () => {
    const range = computeLstAxisRange([
      point(EMPTY, { mean: 22, sd: 0 }),
      point(EMPTY, { mean: 28, sd: 2 }),
      point(EMPTY, { mean: 34, sd: 0 }),
    ]);
    expect(range.min).toBeLessThanOrEqual(22);
    expect(range.max).toBeGreaterThanOrEqual(34);
    expect(range.min).toBeLessThan(22);
    expect(range.max).toBeGreaterThan(34);
    expect(range.min).toBeGreaterThanOrEqual(15);
    expect(range.max).toBeLessThanOrEqual(40);
  });

  it("expands to include wide SD bands without clipping", () => {
    const range = computeLstAxisRange([
      point(EMPTY, { mean: 28, sd: 10 }),
    ]);
    expect(range.min).toBeLessThanOrEqual(18);
    expect(range.max).toBeGreaterThanOrEqual(38);
  });

  it("caps the axis top at 50 °C", () => {
    const range = computeLstAxisRange([
      point(EMPTY, { mean: 55, sd: 4 }),
    ]);
    expect(range.max).toBe(50);
    expect(range.min).toBeLessThan(50);
  });

  it("returns a fallback range when no LST means exist", () => {
    expect(computeLstAxisRange([])).toEqual({ min: 0, max: 40 });
    expect(computeLstAxisRange([point()])).toEqual({ min: 0, max: 40 });
  });
});

describe("computeNdviAxisRange", () => {
  it("caps the NDVI range at -1 to 1", () => {
    const range = computeNdviAxisRange([
      point({ mean: 0.2, sd: 0.1 }),
      point({ mean: 0.5, sd: 0.1 }),
    ]);
    expect(range).toEqual({ min: -1, max: 1 });
  });

  it("does not expand past -1 or 1 when the SD band falls outside", () => {
    const range = computeNdviAxisRange([
      point({ mean: 0.9, sd: 0.3 }),
      point({ mean: -0.8, sd: 0.4 }),
    ]);
    expect(range).toEqual({ min: -1, max: 1 });
  });

  it("returns the -1 to 1 range when no NDVI means exist", () => {
    expect(computeNdviAxisRange([point()])).toEqual({ min: -1, max: 1 });
    expect(computeNdviAxisRange([])).toEqual({ min: -1, max: 1 });
  });
});
