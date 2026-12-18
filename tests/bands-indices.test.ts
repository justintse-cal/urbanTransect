import { describe, expect, it } from "vitest";
import {
  BAND_INDEX,
  BAND_NUMBER,
  QA_INVALID_MASK,
  parseBandValues,
} from "../src/services/landsat/bands";
import {
  deriveIndices,
  isPixelQaValid,
  isSurfaceTempQaValid,
} from "../src/services/landsat/indices";

function bands(overrides: {
  red?: number;
  nir?: number;
  qa?: number;
  st?: number;
  stQa?: number;
  count?: number;
}): number[] {
  const values = [
    100, // Band 1 coastal
    200, // Band 2 blue
    300, // Band 3 green
    overrides.red ?? 0.1, // Band 4 red
    overrides.nir ?? 0.5, // Band 5 NIR
    0.2, // Band 6 SWIR1
    0.1, // Band 7 SWIR2
    overrides.qa ?? 0, // Band 8 Pixel QA
    overrides.st ?? 300, // Band 9 Surface Temperature (K)
    overrides.stQa ?? 234, // Band 10 Surface Temperature QA
  ];
  return overrides.count === undefined ? values : values.slice(0, overrides.count);
}

describe("band layout (fixed)", () => {
  it("maps 1-based band numbers to 0-based getSamples positions", () => {
    expect(BAND_NUMBER).toEqual({
      red: 4,
      nir: 5,
      pixelQa: 8,
      surfaceTemp: 9,
      surfaceTempQa: 10,
    });
    expect(BAND_INDEX).toEqual({
      red: 3,
      nir: 4,
      pixelQa: 7,
      surfaceTemp: 8,
      surfaceTempQa: 9,
    });
  });
});

describe("parseBandValues", () => {
  it("parses space-separated numeric values (Landsat getSamples format)", () => {
    expect(parseBandValues("0.043567501 0.059682500 294.330810547")).toEqual([
      0.043567501, 0.0596825, 294.330810547,
    ]);
  });

  it("parses comma-separated numeric values", () => {
    expect(parseBandValues("287, 395,1228")).toEqual([287, 395, 1228]);
  });

  it("rejects empty, non-numeric and malformed strings", () => {
    expect(parseBandValues("")).toBeNull();
    expect(parseBandValues("   ")).toBeNull();
    expect(parseBandValues("1,NoData,3")).toBeNull();
    expect(parseBandValues("1,,3")).toBeNull();
    expect(parseBandValues(null)).toBeNull();
    expect(parseBandValues(undefined)).toBeNull();
  });

  it("accepts a finite number", () => {
    expect(parseBandValues(42)).toEqual([42]);
    expect(parseBandValues(Number.NaN)).toBeNull();
  });
});

describe("Pixel QA mask", () => {
  it("rejects every low bit (fill, dilated cloud, cirrus, cloud, cloud shadow)", () => {
    expect(QA_INVALID_MASK).toBe(0b11111);
    for (let bit = 0; bit < 5; bit++) {
      expect(isPixelQaValid(1 << bit)).toBe(false);
    }
    // QA with clear bit 6 + cloud bit 3 still rejected.
    expect(isPixelQaValid(0b1001000)).toBe(false);
  });

  it("keeps clear, snow and water pixels", () => {
    expect(isPixelQaValid(0)).toBe(true);
    expect(isPixelQaValid(1 << 6)).toBe(true); // clear
    expect(isPixelQaValid(1 << 5)).toBe(true); // snow
    expect(isPixelQaValid(1 << 7)).toBe(true); // water
    expect(isPixelQaValid((1 << 5) | (1 << 7))).toBe(true); // snow + water
    expect(
      isPixelQaValid((1 << 5) | (1 << 6) | (1 << 7) | (1 << 8) | (1 << 9)),
    ).toBe(true); // snow + clear + water + confidence bits
  });

  it("rejects non-numeric, negative or missing QA", () => {
    expect(isPixelQaValid(null)).toBe(false);
    expect(isPixelQaValid(undefined)).toBe(false);
    expect(isPixelQaValid(Number.NaN)).toBe(false);
    expect(isPixelQaValid(-1)).toBe(false);
  });
});

describe("deriveIndices", () => {
  it("computes NDVI and LST from already-scaled reflectance and Kelvin", () => {
    const result = deriveIndices(bands({ red: 0.1, nir: 0.5, st: 300 }));
    expect(result.ndvi).toBeCloseTo((0.5 - 0.1) / (0.5 + 0.1), 12);
    expect(result.lstCelsius).toBeCloseTo(300 - 273.15, 10);
  });

  it("requires all 10 bands including Band 10 ST QA", () => {
    const nine = bands({ red: 0.2, nir: 0.6, st: 305, count: 9 });
    expect(nine).toHaveLength(9);
    expect(deriveIndices(nine)).toEqual({ ndvi: null, lstCelsius: null });
  });

  it("rejects LST but keeps NDVI when Band 10 ST QA is zero or fill", () => {
    const zeroQa = deriveIndices(
      bands({ red: 0.1, nir: 0.5, qa: 0, stQa: 0 }),
    );
    expect(zeroQa.lstCelsius).toBeNull();
    expect(zeroQa.ndvi).toBeCloseTo(2 / 3, 10);

    const fillQa = deriveIndices(
      bands({ red: 0.1, nir: 0.5, qa: 0, stQa: -9999 }),
    );
    expect(fillQa.lstCelsius).toBeNull();
    expect(fillQa.ndvi).toBeCloseTo(2 / 3, 10);
  });

  it("validates ST QA as a positive finite uncertainty", () => {
    expect(isSurfaceTempQaValid(234)).toBe(true);
    expect(isSurfaceTempQaValid(0)).toBe(false);
    expect(isSurfaceTempQaValid(-9999)).toBe(false);
    expect(isSurfaceTempQaValid(Number.NaN)).toBe(false);
    expect(isSurfaceTempQaValid(null)).toBe(false);
    expect(isSurfaceTempQaValid(undefined)).toBe(false);
  });

  it("applies USGS scale and offset when raw DNs are returned", () => {
    const red = 10000;
    const nir = 30000;
    const st = 44000;
    const result = deriveIndices(bands({ red, nir, st }));
    const redSr = red * 0.0000275 - 0.2;
    const nirSr = nir * 0.0000275 - 0.2;
    const expectedNdvi = (nirSr - redSr) / (nirSr + redSr);
    const expectedLst = st * 0.00341802 + 149 - 273.15;
    expect(result.ndvi).toBeCloseTo(expectedNdvi, 10);
    expect(result.lstCelsius).toBeCloseTo(expectedLst, 8);
  });

  it("returns null values for QA-invalid pixels", () => {
    const result = deriveIndices(bands({ qa: 1 << 3 })); // cloud
    expect(result).toEqual({ ndvi: null, lstCelsius: null });
    expect(deriveIndices(bands({ qa: 1 << 4 })).lstCelsius).toBeNull(); // cloud shadow
  });

  it("handles zero denominator without dropping LST", () => {
    const result = deriveIndices(bands({ red: 0, nir: 0, st: 300 }));
    expect(result.ndvi).toBeNull();
    expect(result.lstCelsius).toBeCloseTo(26.85, 8);
  });

  it("returns null values when required bands are missing", () => {
    expect(deriveIndices([])).toEqual({ ndvi: null, lstCelsius: null });
    expect(deriveIndices([1, 2, 3])).toEqual({
      ndvi: null,
      lstCelsius: null,
    });
    // Missing red/NIR only drops NDVI; valid ST and ST QA still yield LST.
    const withNaN = bands({ red: Number.NaN });
    expect(deriveIndices(withNaN).ndvi).toBeNull();
    expect(deriveIndices(withNaN).lstCelsius).toBeCloseTo(26.85, 8);
  });
});
