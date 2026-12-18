import { describe, expect, it } from "vitest";
import { parseSceneSamples } from "../src/services/landsat/samples";
import { lonLatToWebMercator } from "../src/lib/geo";
import type { TransectPoint } from "../src/types";

const points: TransectPoint[] = [
  { index: 0, lon: 114.1684, lat: 22.2937, distanceM: 0 },
  { index: 1, lon: 114.17, lat: 22.3, distanceM: 60 },
  { index: 2, lon: 114.187, lat: 22.351, distanceM: 6600 },
];

function valueString(
  red: number,
  nir: number,
  qa: number,
  st: number,
  stQa = 234,
): string {
  // getSamples returns band values separated by spaces.
  return [100, 200, 300, red, nir, 0.2, 0.1, qa, st, stQa].join(" ");
}

describe("parseSceneSamples", () => {
  it("aligns samples to transect points by location", () => {
    const [x1, y1] = lonLatToWebMercator(points[1].lon, points[1].lat);
    const result = parseSceneSamples(
      {
        samples: [
          {
            value: valueString(0.1, 0.5, 0, 300),
            location: { x: x1, y: y1, spatialReference: { wkid: 3857 } },
            rasterId: 77,
            resolution: 30,
            locationId: 2,
          },
        ],
      },
      points,
    );

    expect(result.observations).toHaveLength(1);
    expect(result.observations[0].pointIndex).toBe(1);
    expect(result.observations[0].ndvi).toBeCloseTo(2 / 3, 10);
    expect(result.observations[0].lstCelsius).toBeCloseTo(26.85, 8);
  });

  it("skips QA-invalid and non-numeric samples", () => {
    const result = parseSceneSamples(
      {
        samples: [
          {
            value: valueString(0.1, 0.5, 1 << 3, 300), // cloud
            location: { x: 114.1684, y: 22.2937, spatialReference: { wkid: 4326 } },
          },
          {
            value: valueString(0.1, 0.5, 0, 300, 0), // ST QA invalid
            location: { x: 114.1684, y: 22.2937, spatialReference: { wkid: 4326 } },
          },
          { value: "NoData", locationId: 2 },
        ],
      },
      points,
    );
    // The pixel with valid Pixel QA but invalid ST QA still yields NDVI.
    expect(result.observations).toHaveLength(1);
    expect(result.observations[0].ndvi).toBeCloseTo(2 / 3, 10);
    expect(result.observations[0].lstCelsius).toBeNull();
  });

  it("falls back to locationId (0-based) when sample location is missing", () => {
    const result = parseSceneSamples(
      {
        samples: [
          {
            value: valueString(0.2, 0.6, 0, 305),
            locationId: 2, // 0-based -> point index 2
          },
        ],
      },
      points,
    );
    expect(result.observations).toHaveLength(1);
    expect(result.observations[0].pointIndex).toBe(2);
    expect(result.observations[0].ndvi).toBeCloseTo(0.5, 10);
  });

  it("parses a real space-separated getSamples value with valid QA", () => {
    const result = parseSceneSamples(
      {
        samples: [
          {
            location: {
              x: 114.1684,
              y: 22.2937,
              spatialReference: { wkid: 4326, latestWkid: 4326 },
            },
            locationId: 0,
            value:
              "0.043567501 0.059682500 0.077584997 0.064522497 0.066722497 0.047555000 0.035840001 21952.000000000 294.330810547 234.000000000",
            rasterId: 3538998,
            resolution: 30,
          },
        ],
      },
      points,
    );
    expect(result.observations).toHaveLength(1);
    expect(result.observations[0].pointIndex).toBe(0);
    expect(result.observations[0].lstCelsius).toBeCloseTo(21.1808, 4);
    expect(result.observations[0].ndvi).toBeCloseTo(
      (0.066722497 - 0.064522497) / (0.066722497 + 0.064522497),
      8,
    );
  });

  it("returns empty observations for an empty/error response", () => {
    expect(parseSceneSamples(null, points).observations).toHaveLength(0);
    expect(parseSceneSamples({}, points).observations).toHaveLength(0);
  });
});
