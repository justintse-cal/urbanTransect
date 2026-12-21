import { describe, expect, it } from "vitest";
import {
  getLandCoverClass,
  parseLandCoverCode,
  parseLandCoverLayers,
  parseLandCoverSamples,
  selectLatestLandCoverLayer,
} from "../src/services/landcover/sentinelLandcover";
import type { TransectPoint } from "../src/types";

const layers = [
  { objectId: 1, year: 2017 },
  { objectId: 5, year: 2021 },
  { objectId: 8, year: 2024 },
  { objectId: 9, year: 2025 },
];

const points: TransectPoint[] = [
  { index: 0, lon: 114.1684, lat: 22.2937, distanceM: 0 },
  { index: 1, lon: 114.17, lat: 22.3, distanceM: 60 },
  { index: 2, lon: 114.187, lat: 22.351, distanceM: 6600 },
];

describe("selectLatestLandCoverLayer", () => {
  it("uses the latest annual layer inside the selected date range", () => {
    expect(selectLatestLandCoverLayer(layers, "2021-01-01", "2026-01-01")).toEqual(
      { objectId: 9, year: 2025 },
    );
    expect(selectLatestLandCoverLayer(layers, "2021-01-01", "2024-06-30")).toEqual(
      { objectId: 8, year: 2024 },
    );
    expect(selectLatestLandCoverLayer(layers, "2016-01-01", "2018-12-31")).toEqual(
      { objectId: 1, year: 2017 },
    );
  });

  it("returns null when no layer is in the range", () => {
    expect(
      selectLatestLandCoverLayer(layers, "2026-01-01", "2026-12-31"),
    ).toBeNull();
    expect(
      selectLatestLandCoverLayer(layers, "2030-01-01", "2029-01-01"),
    ).toBeNull();
  });
});

describe("parseLandCoverLayers", () => {
  it("parses service attributes, deduplicates object ids, and sorts newest first", () => {
    const parsed = parseLandCoverLayers([
      { attributes: { OBJECTID: 8, Year: 2024 } },
      { attributes: { OBJECTID: 9, Year: 2025 } },
      { attributes: { OBJECTID: 8, Year: 2024 } },
      { attributes: { OBJECTID: 1 } },
      {},
    ]);
    expect(parsed).toEqual([
      { objectId: 9, year: 2025 },
      { objectId: 8, year: 2024 },
    ]);
  });
});

describe("land-cover class codes", () => {
  it("maps service class codes to names and official colors", () => {
    expect(getLandCoverClass(1)).toMatchObject({ name: "Water", color: "#1a5bab" });
    expect(getLandCoverClass(7)).toMatchObject({ name: "Built Area" });
    expect(getLandCoverClass(11)).toMatchObject({ name: "Rangeland" });
    expect(getLandCoverClass(null)).toMatchObject({ code: null, name: "No Data" });
    expect(getLandCoverClass(3)).toMatchObject({ code: null, name: "No Data" });
  });

  it("parses numeric strings and rejects unused or non-numeric values", () => {
    expect(parseLandCoverCode("1")).toBe(1);
    expect(parseLandCoverCode("7")).toBe(7);
    expect(parseLandCoverCode(11)).toBe(11);
    expect(parseLandCoverCode("NoData")).toBeNull();
    expect(parseLandCoverCode("")).toBeNull();
    expect(parseLandCoverCode("3")).toBeNull();
    expect(parseLandCoverCode("6")).toBeNull();
    expect(parseLandCoverCode("abc")).toBeNull();
    expect(parseLandCoverCode(null)).toBeNull();
  });
});

describe("parseLandCoverSamples", () => {
  it("aligns samples by locationId and fills missing points with No Data", () => {
    const samples = parseLandCoverSamples(
      {
        samples: [
          { locationId: 2, value: "7" },
          { locationId: 0, value: "1" },
        ],
      },
      points,
    );
    expect(samples).toEqual([
      { pointIndex: 0, code: 1 },
      { pointIndex: 1, code: null },
      { pointIndex: 2, code: 7 },
    ]);
  });

  it("falls back to response order without locationId", () => {
    const samples = parseLandCoverSamples(
      {
        samples: [{ value: "2" }, { value: "NoData" }, { value: "11" }],
      },
      points,
    );
    expect(samples.map((sample) => sample.code)).toEqual([2, null, 11]);
  });

  it("returns No Data for an empty response", () => {
    expect(parseLandCoverSamples(null, points).map((sample) => sample.code)).toEqual([
      null,
      null,
      null,
    ]);
  });
});
