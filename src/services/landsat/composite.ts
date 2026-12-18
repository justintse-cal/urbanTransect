import type { Stat, TransectPoint, TransectPointResult } from "../../types";

export type PointObservations = {
  ndvi: number[];
  lstCelsius: number[];
};

/** Compute temporal min / median / max. Median averages the two middle values for even counts. */
export function computeStat(values: number[]): Stat {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) {
    return { min: null, median: null, max: null };
  }
  const sorted = [...finite].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? sorted[middle]
      : (sorted[middle - 1] + sorted[middle]) / 2;

  return {
    min: sorted[0],
    median,
    max: sorted[sorted.length - 1],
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
