import { describe, expect, it } from "vitest";
import {
  addObservation,
  computeStat,
  createPointObservations,
  finalizeResults,
} from "../src/services/landsat/composite";
import type { TransectPoint } from "../src/types";

describe("computeStat", () => {
  it("computes min, median and max for odd counts", () => {
    expect(computeStat([0.4, 0.1, 0.7])).toEqual({
      min: 0.1,
      median: 0.4,
      max: 0.7,
    });
  });

  it("averages the two middle values for even counts", () => {
    expect(computeStat([4, 1, 3, 2])).toEqual({
      min: 1,
      median: 2.5,
      max: 4,
    });
  });

  it("returns nulls when there are no observations", () => {
    expect(computeStat([])).toEqual({ min: null, median: null, max: null });
    expect(computeStat([Number.NaN, Infinity])).toEqual({
      min: null,
      median: null,
      max: null,
    });
  });

  it("keeps a single observation for min, median and max", () => {
    expect(computeStat([26.85])).toEqual({
      min: 26.85,
      median: 26.85,
      max: 26.85,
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
    expect(results[0].ndvi.min).toBeCloseTo(0.2, 10);
    expect(results[0].ndvi.median).toBeCloseTo(0.4, 10);
    expect(results[0].ndvi.max).toBeCloseTo(0.6, 10);
    expect(results[0].lstCelsius.min).toBe(30);
    expect(results[0].lstCelsius.median).toBe(33);
    expect(results[0].lstCelsius.max).toBe(40);

    expect(results[1].ndvi).toEqual({ min: -0.1, median: 0, max: 0.1 });
    expect(results[1].lstCelsius).toEqual({
      min: 20,
      median: 20,
      max: 20,
    });

    // No observations at point 2 -> gaps.
    expect(results[2].ndvi).toEqual({
      min: null,
      median: null,
      max: null,
    });
    expect(results[2].lstCelsius).toEqual({
      min: null,
      median: null,
      max: null,
    });
  });

  it("ignores observations for out-of-range points", () => {
    const observations = createPointObservations(1);
    addObservation(observations, 5, 0.5, 25);
    expect(observations[0].ndvi).toHaveLength(0);
  });
});
