import esriRequest from "@arcgis/core/request.js";
import type { LandsatScene, TransectPoint } from "../../types";
import { MIN_BAND_VALUES, parseBandValues } from "./bands";
import { deriveIndices } from "./indices";
import { webMercatorToLonLat, type SpatialReferenceLike } from "../../lib/geo";

export type SceneSampleResult = {
  observations: Array<{
    pointIndex: number;
    ndvi: number | null;
    lstCelsius: number | null;
  }>;
};

export type SampleLocation = {
  x?: number;
  y?: number;
  spatialReference?: SpatialReferenceLike;
};

export type RawSample = {
  value?: unknown;
  location?: SampleLocation | null;
  rasterId?: number;
  resolution?: number;
  locationId?: number;
};

export type GetSamplesResponse = {
  samples?: RawSample[];
  error?: { code?: number; message?: string } | null;
};

export type SceneSampleError = Error & {
  code?: number;
  httpStatus?: number;
};

export type SceneSampleTiming = {
  parseMs: number;
};

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function locationToLonLat(location: SampleLocation | null | undefined): [number, number] | null {
  if (
    !location ||
    typeof location.x !== "number" ||
    typeof location.y !== "number" ||
    !Number.isFinite(location.x) ||
    !Number.isFinite(location.y)
  ) {
    return null;
  }
  const sr = location.spatialReference;
  const wkid = sr?.wkid ?? sr?.latestWkid;
  if (wkid === 4326) return [location.x, location.y];
  return webMercatorToLonLat(location.x, location.y);
}

/**
 * Map one returned sample to a transect point.
 * Returns are usually in input order with a 0-based locationId. A matching
 * locationId and location take an O(1) fast path; otherwise match by nearest
 * location, then by locationId/order as a fallback.
 */
function resolvePointIndex(
  sample: RawSample | undefined,
  order: number,
  points: TransectPoint[],
): number {
  const locationIndex =
    typeof sample?.locationId === "number" && Number.isFinite(sample.locationId)
      ? Math.trunc(sample.locationId)
      : -1;
  const idPoint =
    locationIndex >= 0 && locationIndex < points.length
      ? points[locationIndex]
      : undefined;

  const lonLat = locationToLonLat(sample?.location);
  if (lonLat) {
    if (
      idPoint &&
      Math.abs(idPoint.lon - lonLat[0]) <= 1e-5 &&
      Math.abs(idPoint.lat - lonLat[1]) <= 1e-5
    ) {
      return idPoint.index;
    }

    let bestDistance = Infinity;
    let bestIndex = -1;
    for (const point of points) {
      const dLon = point.lon - lonLat[0];
      const dLat = point.lat - lonLat[1];
      const squared = dLon * dLon + dLat * dLat;
      if (squared < bestDistance) {
        bestDistance = squared;
        bestIndex = point.index;
      }
    }
    // Reject wildly mismatched locations (> ~0.05 degrees ≈ 5 km).
    if (bestDistance <= 0.05 * 0.05) return bestIndex;
    if (idPoint) return idPoint.index;
    return order < points.length ? points[order].index : -1;
  }

  if (idPoint) return idPoint.index;
  return order < points.length ? points[order].index : -1;
}

/**
 * Align samples returned by getSamples to the input transect points.
 * Uses nearest coordinate matching when locations are present, otherwise
 * falls back to locationId (0-based) / response order.
 */
export function parseSceneSamples(
  data: GetSamplesResponse | null | undefined,
  points: TransectPoint[],
): SceneSampleResult {
  const samples = data?.samples ?? [];
  const byPoint = new Map<
    number,
    { ndvi: number | null; lstCelsius: number | null }
  >();

  for (let order = 0; order < samples.length; order++) {
    const sample = samples[order];
    const bandValues = parseBandValues(sample?.value);
    if (!bandValues || bandValues.length < MIN_BAND_VALUES) continue;

    const indices = deriveIndices(bandValues);
    if (indices.ndvi === null && indices.lstCelsius === null) continue;

    const pointIndex = resolvePointIndex(sample, order, points);
    if (pointIndex < 0) continue;

    byPoint.set(pointIndex, {
      ndvi: indices.ndvi,
      lstCelsius: indices.lstCelsius,
    });
  }

  const observations = Array.from(byPoint.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([pointIndex, values]) => ({
      pointIndex,
      ndvi: values.ndvi,
      lstCelsius: values.lstCelsius,
    }));

  return { observations };
}

/**
 * Sample all transect points for a single scene using a multipoint and a
 * LockRaster mosaic rule that restricts the request to that scene's objectid.
 */
export async function fetchSceneSamples(
  serviceUrl: string,
  scene: LandsatScene,
  points: TransectPoint[],
  signal?: AbortSignal,
  timing?: SceneSampleTiming,
): Promise<SceneSampleResult> {
  const geometry = JSON.stringify({
    points: points.map((point) => [point.lon, point.lat]),
    spatialReference: { wkid: 4326 },
  });

  const mosaicRule = JSON.stringify({
    mosaicMethod: "esriMosaicLockRaster",
    lockRasterIds: [scene.objectId],
    ascending: false,
    where: `objectid in (${scene.objectId})`,
  });

  const response = await esriRequest<GetSamplesResponse>(
    `${serviceUrl}/getSamples`,
    {
      query: {
        geometryType: "esriGeometryMultipoint",
        geometry,
        mosaicRule,
        returnFirstValueOnly: "true",
        f: "json",
      },
      responseType: "json",
      signal,
    },
  );

  const data = response.data;
  if (data?.error) {
    const error = new Error(
      data.error.message || `Failed to sample scene ${scene.name}.`,
    ) as SceneSampleError;
    if (typeof data.error.code === "number") error.code = data.error.code;
    throw error;
  }

  const parseStartedAt = nowMs();
  const parsed = parseSceneSamples(data, points);
  if (timing) timing.parseMs += nowMs() - parseStartedAt;
  return parsed;
}
