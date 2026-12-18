import { describe, expect, it } from "vitest";
import {
  haversineMeters,
  lonLatToWebMercator,
  toLonLatPath,
  webMercatorToLonLat,
} from "../src/lib/geo";

describe("web mercator helpers", () => {
  it("round-trips lon/lat through Web Mercator", () => {
    const [x, y] = lonLatToWebMercator(114.17, 22.32);
    const [lon, lat] = webMercatorToLonLat(x, y);
    expect(lon).toBeCloseTo(114.17, 8);
    expect(lat).toBeCloseTo(22.32, 8);
  });

  it("converts a Web Mercator path to WGS84 and leaves geographic paths alone", () => {
    const [x1, y1] = lonLatToWebMercator(114.1684, 22.2937);
    const [x2, y2] = lonLatToWebMercator(114.187, 22.351);

    const mercatorPath = toLonLatPath(
      [
        [x1, y1],
        [x2, y2],
      ],
      { wkid: 102100, latestWkid: 3857 },
    );
    expect(mercatorPath[0][0]).toBeCloseTo(114.1684, 6);
    expect(mercatorPath[0][1]).toBeCloseTo(22.2937, 6);
    expect(mercatorPath[1][0]).toBeCloseTo(114.187, 6);
    expect(mercatorPath[1][1]).toBeCloseTo(22.351, 6);

    expect(
      toLonLatPath(
        [
          [114.17, 22.32],
          [114.18, 22.33],
        ],
        { wkid: 4326 },
      ),
    ).toEqual([
      [114.17, 22.32],
      [114.18, 22.33],
    ]);
  });

  it("measures the Hong Kong test transect at a plausible geodesic length", () => {
    const meters = haversineMeters([114.1684, 22.2937], [114.187, 22.351]);
    expect(meters).toBeGreaterThan(6000);
    expect(meters).toBeLessThan(7500);
  });
});
