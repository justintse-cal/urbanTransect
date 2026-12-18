import type { LonLat, TransectPoint } from "../types";
import { DEFAULT_SAMPLE_SPACING_METERS } from "../config";
import { haversineMeters } from "./geo";

export type SampleTransectOptions = {
  spacingMeters?: number;
  minPoints?: number;
  maxPoints?: number;
};

export type SampledTransect = {
  points: TransectPoint[];
  lengthM: number;
};

/**
 * Sample a polyline at equal geodesic intervals.
 *
 * N = min(maxPoints, max(minPoints, ceil(length / spacing) + 1))
 * Defaults: 30 m spacing (Landsat resolution), 30-400 points.
 */
export function sampleTransect(
  vertices: LonLat[],
  options: SampleTransectOptions = {},
): SampledTransect {
  const spacingMeters = Math.max(
    1,
    options.spacingMeters ?? DEFAULT_SAMPLE_SPACING_METERS,
  );
  const minPoints = options.minPoints ?? 30;
  const maxPoints = options.maxPoints ?? 400;

  // Remove duplicate / zero-length consecutive vertices.
  const cleaned: LonLat[] = [];
  for (const vertex of vertices) {
    if (!Number.isFinite(vertex[0]) || !Number.isFinite(vertex[1])) continue;
    const previous = cleaned[cleaned.length - 1];
    if (previous && haversineMeters(previous, vertex) < 1e-4) continue;
    cleaned.push([vertex[0], vertex[1]]);
  }

  if (cleaned.length < 2) {
    return { points: [], lengthM: 0 };
  }

  const segmentLengths: number[] = [];
  let lengthM = 0;
  for (let i = 1; i < cleaned.length; i++) {
    const segmentLength = haversineMeters(cleaned[i - 1], cleaned[i]);
    segmentLengths.push(segmentLength);
    lengthM += segmentLength;
  }

  if (lengthM <= 0) {
    return { points: [], lengthM: 0 };
  }

  const target = Math.ceil(lengthM / spacingMeters) + 1;
  const count = Math.min(maxPoints, Math.max(minPoints, target));

  const points: TransectPoint[] = [];
  let segmentIndex = 0;
  let cumulative = 0;

  for (let i = 0; i < count; i++) {
    const distanceM = (lengthM * i) / (count - 1);

    while (
      segmentIndex < segmentLengths.length - 1 &&
      distanceM > cumulative + segmentLengths[segmentIndex]
    ) {
      cumulative += segmentLengths[segmentIndex];
      segmentIndex++;
    }

    const segmentLength = segmentLengths[segmentIndex];
    const start = cleaned[segmentIndex];
    const end = cleaned[segmentIndex + 1];
    const t =
      segmentLength > 0
        ? Math.max(0, Math.min(1, (distanceM - cumulative) / segmentLength))
        : 0;

    points.push({
      index: i,
      lon: start[0] + (end[0] - start[0]) * t,
      lat: start[1] + (end[1] - start[1]) * t,
      distanceM,
    });
  }

  return { points, lengthM };
}
