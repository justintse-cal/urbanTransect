import type { Stat, TransectPoint, TransectPointResult } from "../../types";

export type PointObservations = {
  ndvi: number[];
  lstCelsius: number[];
};

/**
 * Compute per-point mean and sample standard deviation (n − 1).
 * A single valid observation has zero spread.
 */
export function computeStat(values: number[]): Stat {
  const finite = values.filter((v) => Number.isFinite(v));
  const count = finite.length;
  if (count === 0) {
    return { mean: null, sd: null };
  }

  let sum = 0;
  for (const value of finite) sum += value;
  const mean = sum / count;

  if (count === 1) {
    return { mean, sd: 0 };
  }

  let squaredDiffSum = 0;
  for (const value of finite) {
    const diff = value - mean;
    squaredDiffSum += diff * diff;
  }

  return {
    mean,
    sd: Math.sqrt(squaredDiffSum / (count - 1)),
  };
}

export function createPointObservations(count: number): PointObservations[] {
  return Array.from({ length: count }, () => ({
    ndvi: [],
    lstCelsius: [],
  }));
}

export function addObservation(
  observations: PointObservations[],
  pointIndex: number,
  ndvi: number | null,
  lstCelsius: number | null,
): void {
  const point = observations[pointIndex];
  if (!point) return;
  if (ndvi !== null && Number.isFinite(ndvi)) point.ndvi.push(ndvi);
  if (lstCelsius !== null && Number.isFinite(lstCelsius)) {
    point.lstCelsius.push(lstCelsius);
  }
}

export function finalizeResults(
  points: TransectPoint[],
  observations: PointObservations[],
): TransectPointResult[] {
  return points.map((point, index) => {
    const observed = observations[index] ?? { ndvi: [], lstCelsius: [] };
    return {
      ...point,
      ndvi: computeStat(observed.ndvi),
      lstCelsius: computeStat(observed.lstCelsius),
    };
  });
}
