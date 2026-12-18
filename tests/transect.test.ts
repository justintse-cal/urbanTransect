import { describe, expect, it } from "vitest";
import { sampleTransect } from "../src/lib/transect";
import type { LonLat } from "../src/types";

describe("sampleTransect", () => {
  it("samples a short transect with the minimum of 30 points", () => {
    const vertices: LonLat[] = [
      [114.1684, 22.2937],
      [114.1724, 22.2967],
    ];
    const { points, lengthM } = sampleTransect(vertices);
    expect(lengthM).toBeGreaterThan(0);
    expect(points).toHaveLength(30);
    expect(points[0]).toMatchObject({ index: 0, distanceM: 0 });
    expect(points[0].lon).toBeCloseTo(vertices[0][0], 8);
    expect(points[0].lat).toBeCloseTo(vertices[0][1], 8);
    expect(points[29].distanceM).toBeCloseTo(lengthM, 6);
    expect(points[29].lon).toBeCloseTo(vertices[1][0], 8);
    expect(points[29].lat).toBeCloseTo(vertices[1][1], 8);
  });

  it("uses 30 m default spacing on the Hong Kong test transect", () => {
    const { points, lengthM } = sampleTransect([
      [114.1684, 22.2937],
      [114.187, 22.351],
    ]);
    // ~6.6 km -> ceil(6600 / 30) + 1 ≈ 221 points
    expect(lengthM).toBeGreaterThan(6000);
    expect(lengthM).toBeLessThan(7500);
    expect(points.length).toBe(Math.ceil(lengthM / 30) + 1);
    for (let i = 1; i < points.length; i++) {
      const spacing = points[i].distanceM - points[i - 1].distanceM;
      expect(spacing).toBeGreaterThan(25);
      expect(spacing).toBeLessThan(35);
    }
  });

  it("honours a custom spacing in metres", () => {
    const { points, lengthM } = sampleTransect(
      [
        [114.1684, 22.2937],
        [114.187, 22.351],
      ],
      { spacingMeters: 100 },
    );
    expect(points.length).toBe(Math.ceil(lengthM / 100) + 1);
    for (let i = 1; i < points.length; i++) {
      const spacing = points[i].distanceM - points[i - 1].distanceM;
      expect(spacing).toBeGreaterThan(90);
      expect(spacing).toBeLessThan(110);
    }
  });

  it("clamps very long transects to 400 points", () => {
    const { points, lengthM } = sampleTransect([
      [114.0, 22.0],
      [115.0, 22.0],
    ]);
    expect(lengthM).toBeGreaterThan(100000);
    expect(points).toHaveLength(400);
    expect(points[0].distanceM).toBe(0);
    expect(points[399].distanceM).toBeCloseTo(lengthM, 6);
  });

  it("walks multi-vertex polylines and ignores duplicate vertices", () => {
    const vertices: LonLat[] = [
      [114.17, 22.3],
      [114.17, 22.3],
      [114.18, 22.3],
      [114.18, 22.31],
    ];
    const { points, lengthM } = sampleTransect(vertices);
    expect(points.length).toBeGreaterThanOrEqual(30);
    expect(points[points.length - 1].lon).toBeCloseTo(114.18, 8);
    expect(points[points.length - 1].lat).toBeCloseTo(22.31, 8);
    expect(points[points.length - 1].distanceM).toBeCloseTo(lengthM, 6);
    // Distances increase monotonically.
    for (let i = 1; i < points.length; i++) {
      expect(points[i].distanceM).toBeGreaterThan(points[i - 1].distanceM);
    }
  });

  it("returns no points for degenerate input", () => {
    expect(sampleTransect([]).points).toHaveLength(0);
    expect(sampleTransect([[114.17, 22.3]]).points).toHaveLength(0);
    expect(
      sampleTransect([
        [114.17, 22.3],
        [114.17, 22.3],
      ]).points,
    ).toHaveLength(0);
  });
});
