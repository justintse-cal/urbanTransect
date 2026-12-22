import { describe, expect, it } from "vitest";
import {
  formatDistanceMeters,
  haversineMeters,
  lonLatToWebMercator,
  polylineMetrics,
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

  it("finds the length and midpoint of a multi-segment polyline", () => {
    const vertices: [number, number][] = [
      [114.17, 22.3],
      [114.18, 22.3],
    ];
    const { lengthM, midpoint } = polylineMetrics(vertices);
    expect(lengthM).toBeCloseTo(haversineMeters(vertices[0], vertices[1]), 6);
    expect(midpoint?.[0]).toBeCloseTo(114.175, 5);
    expect(midpoint?.[1]).toBeCloseTo(22.3, 5);
    expect(polylineMetrics([vertices[0]])).toEqual({ lengthM: 0, midpoint: null });
  });

  it("formats distances in metres and kilometres", () => {
    expect(formatDistanceMeters(0)).toBe("0 m");
    expect(formatDistanceMeters(345.4)).toBe("345 m");
    expect(formatDistanceMeters(1234)).toBe("1.23 km");
  });
});
