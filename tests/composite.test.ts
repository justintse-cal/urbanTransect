import { describe, expect, it } from "vitest";
import {
  addObservation,
  computeStat,
  createPointObservations,
  finalizeResults,
} from "../src/services/landsat/composite";
import type { TransectPoint } from "../src/types";

describe("computeStat", () => {
  it("computes mean and sample SD for odd counts", () => {
    const stat = computeStat([0.4, 0.1, 0.7]);
    expect(stat.mean).toBeCloseTo(0.4, 12);
    expect(stat.sd).toBeCloseTo(0.3, 12);
  });

  it("uses n − 1 for the sample SD of even counts", () => {
    const stat = computeStat([4, 1, 3, 2]);
    expect(stat.mean).toBe(2.5);
    expect(stat.sd).toBeCloseTo(Math.sqrt(5 / 3), 12);
  });

  it("returns nulls when there are no observations", () => {
    expect(computeStat([])).toEqual({ mean: null, sd: null });
    expect(computeStat([Number.NaN, Infinity])).toEqual({
      mean: null,
      sd: null,
    });
  });

  it("keeps a single observation with zero SD", () => {
    expect(computeStat([26.85])).toEqual({
      mean: 26.85,
      sd: 0,
    });
  });
});

describe("per-point composite reduction", () => {
  const points: TransectPoint[] = [
    { index: 0, lon: 114.17, lat: 22.3, distanceM: 0 },
    { index: 1, lon: 114.171, lat: 22.301, distanceM: 60 },
    { index: 2, lon: 114.172, lat: 22.302, distanceM: 120 },
  ];

  it("reduces observations independently per point and index", () => {
    const observations = createPointObservations(points.length);
    addObservation(observations, 0, 0.2, 30);
    addObservation(observations, 0, 0.6, 34);
    addObservation(observations, 0, 0.4, 32);
    addObservation(observations, 0, null, 40);
    addObservation(observations, 1, -0.1, null);
    addObservation(observations, 1, 0.1, 20);

    const results = finalizeResults(points, observations);
    expect(results).toHaveLength(3);
    expect(results[0].ndvi.mean).toBeCloseTo(0.4, 10);
    expect(results[0].ndvi.sd).toBeCloseTo(0.2, 10);
    expect(results[0].lstCelsius.mean).toBe(34);
    expect(results[0].lstCelsius.sd).toBeCloseTo(Math.sqrt(56 / 3), 10);

    expect(results[1].ndvi.mean).toBeCloseTo(0, 10);
    expect(results[1].ndvi.sd).toBeCloseTo(Math.sqrt(0.02), 10);
    expect(results[1].lstCelsius).toEqual({ mean: 20, sd: 0 });

    // No observations at point 2 -> gaps.
    expect(results[2].ndvi).toEqual({ mean: null, sd: null });
    expect(results[2].lstCelsius).toEqual({ mean: null, sd: null });
  });

  it("ignores observations for out-of-range points", () => {
    const observations = createPointObservations(1);
    addObservation(observations, 5, 0.5, 25);
    expect(observations[0].ndvi).toHaveLength(0);
  });
});
