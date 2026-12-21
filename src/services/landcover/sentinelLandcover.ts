import esriRequest from "@arcgis/core/request.js";
import type { LandCoverSample, TransectPoint } from "../../types";

export const SENTINEL_LANDCOVER_SERVICE_URL =
  "https://ic.imagery1.arcgis.com/arcgis/rest/services/Sentinel2_10m_LandCover/ImageServer";

export type LandCoverClassInfo = {
  /** Service class code. Null means No Data. */
  code: number | null;
  name: string;
  color: string;
};

/**
 * Sentinel-2 10 m Land Cover classes and official legend colors.
 * Codes 3 and 6 are not used by this service.
 */
export const LAND_COVER_CLASSES: readonly LandCoverClassInfo[] = [
  { code: 1, name: "Water", color: "#1a5bab" },
  { code: 2, name: "Trees", color: "#358221" },
  { code: 4, name: "Flooded Vegetation", color: "#87d19e" },
  { code: 5, name: "Crops", color: "#ffdb5c" },
  { code: 7, name: "Built Area", color: "#ed022a" },
  { code: 8, name: "Bare Ground", color: "#ede9e4" },
  { code: 9, name: "Snow/Ice", color: "#f2faff" },
  { code: 10, name: "Clouds", color: "#c8c8c8" },
  { code: 11, name: "Rangeland", color: "#efcfa8" },
];

export const LAND_COVER_NO_DATA: LandCoverClassInfo = {
  code: null,
  name: "No Data",
  color: "#ffffff",
};

const CLASS_BY_CODE = new Map<number, LandCoverClassInfo>(
  LAND_COVER_CLASSES.map((entry) => [entry.code as number, entry]),
);

export function getLandCoverClass(
  code: number | null | undefined,
): LandCoverClassInfo {
  if (code === null || code === undefined) return LAND_COVER_NO_DATA;
  return CLASS_BY_CODE.get(code) ?? LAND_COVER_NO_DATA;
}

export type LandCoverLayer = {
  objectId: number;
  year: number;
};

export type LandCoverFetchResult = {
  year: number;
  samples: LandCoverSample[];
};

type LandCoverQueryResponse = {
  features?: Array<{ attributes?: Record<string, unknown> | null }>;
  error?: { code?: number; message?: string } | null;
};

type LandCoverGetSamplesResponse = {
  samples?: Array<{
    value?: unknown;
    locationId?: number;
  }>;
  error?: { code?: number; message?: string } | null;
};

const sampleCache = new Map<string, LandCoverSample[]>();
const MAX_SAMPLE_CACHE_ENTRIES = 24;
let cachedCatalog: { serviceUrl: string; layers: LandCoverLayer[] } | null =
  null;

function pickNumber(
  attributes: Record<string, unknown>,
  keys: string[],
): number | null {
  for (const key of keys) {
    const value = attributes[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

/** Parse catalog features into annual land-cover layers, newest first. */
export function parseLandCoverLayers(
  features: Array<{ attributes?: Record<string, unknown> | null }> | undefined,
): LandCoverLayer[] {
  if (!features?.length) return [];
  const byObjectId = new Map<number, LandCoverLayer>();

  for (const feature of features) {
    const attributes = feature.attributes;
    if (!attributes) continue;
    const objectId = pickNumber(attributes, ["OBJECTID", "objectid", "ObjectID"]);
    const year = pickNumber(attributes, ["Year", "year", "YEAR"]);
    if (objectId === null || year === null) continue;
    byObjectId.set(Math.trunc(objectId), {
      objectId: Math.trunc(objectId),
      year: Math.trunc(year),
    });
  }

  return [...byObjectId.values()].sort((a, b) => b.year - a.year);
}

function yearFromIsoDate(value: string): number | null {
  const match = /^(\d{4})-\d{2}-\d{2}$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  return Number.isFinite(year) ? year : null;
}

/**
 * Pick the latest annual layer whose year is inside the selected date range.
 * A range from 2021 to mid-2024 uses 2024; a 2026-only range returns null.
 */
export function selectLatestLandCoverLayer(
  layers: LandCoverLayer[],
  startDate: string,
  endDate: string,
): LandCoverLayer | null {
  const startYear = yearFromIsoDate(startDate);
  const endYear = yearFromIsoDate(endDate);
  if (startYear === null || endYear === null || startYear > endYear) return null;

  let latest: LandCoverLayer | null = null;
  for (const layer of layers) {
    if (layer.year < startYear || layer.year > endYear) continue;
    if (!latest || layer.year > latest.year) latest = layer;
  }
  return latest;
}

export function parseLandCoverCode(value: unknown): number | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    return getLandCoverClass(Math.trunc(value)).code;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || /^nodata$/i.test(trimmed)) return null;
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric)) return null;
  return getLandCoverClass(Math.trunc(numeric)).code;
}

/**
 * Align land-cover class values to the input points.
 * Uses the 0-based locationId, then response order, then No Data.
 */
export function parseLandCoverSamples(
  data: LandCoverGetSamplesResponse | null | undefined,
  points: TransectPoint[],
): LandCoverSample[] {
  const codes: Array<number | null> = new Array(points.length).fill(null);
  const samples = data?.samples ?? [];

  for (let order = 0; order < samples.length; order++) {
    const sample = samples[order];
    let pointIndex = order;
    if (
      typeof sample?.locationId === "number" &&
      Number.isFinite(sample.locationId)
    ) {
      const candidate = Math.trunc(sample.locationId);
      if (candidate >= 0 && candidate < points.length) pointIndex = candidate;
    }
    if (pointIndex < 0 || pointIndex >= points.length) continue;
    codes[pointIndex] = parseLandCoverCode(sample?.value);
  }

  return points.map((point, index) => ({
    pointIndex: point.index,
    code: codes[index],
  }));
}

function pointsCacheKey(points: TransectPoint[]): string {
  return points
    .map((point) => `${point.lon.toFixed(6)},${point.lat.toFixed(6)}`)
    .join(";");
}

function rememberSamples(key: string, samples: LandCoverSample[]): void {
  if (sampleCache.has(key)) sampleCache.delete(key);
  if (sampleCache.size >= MAX_SAMPLE_CACHE_ENTRIES) {
    const oldestKey = sampleCache.keys().next().value;
    if (oldestKey !== undefined) sampleCache.delete(oldestKey);
  }
  sampleCache.set(key, samples);
}

async function queryLandCoverLayers(
  serviceUrl: string,
  signal?: AbortSignal,
): Promise<LandCoverLayer[]> {
  if (cachedCatalog?.serviceUrl === serviceUrl) return cachedCatalog.layers;

  const response = await esriRequest<LandCoverQueryResponse>(
    `${serviceUrl}/query`,
    {
      query: {
        where: "1=1",
        outFields: "OBJECTID,Year",
        returnGeometry: "false",
        orderByFields: "Year DESC",
        resultRecordCount: "100",
        f: "json",
      },
      responseType: "json",
      signal,
    },
  );

  const data = response.data;
  if (data?.error) {
    throw new Error(
      data.error.message || "The land-cover catalog query failed.",
    );
  }

  const layers = parseLandCoverLayers(data?.features);
  cachedCatalog = { serviceUrl, layers };
  return layers;
}

async function fetchLandCoverSamplesForLayer(
  serviceUrl: string,
  layer: LandCoverLayer,
  points: TransectPoint[],
  signal?: AbortSignal,
): Promise<LandCoverSample[]> {
  const cacheKey = `${serviceUrl}|${layer.objectId}|${pointsCacheKey(points)}`;
  const cached = sampleCache.get(cacheKey);
  if (cached) {
    sampleCache.delete(cacheKey);
    sampleCache.set(cacheKey, cached);
    return cached;
  }

  const geometry = JSON.stringify({
    points: points.map((point) => [point.lon, point.lat]),
    spatialReference: { wkid: 4326 },
  });
  const mosaicRule = JSON.stringify({
    mosaicMethod: "esriMosaicLockRaster",
    lockRasterIds: [layer.objectId],
  });

  const response = await esriRequest<LandCoverGetSamplesResponse>(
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
    throw new Error(data.error.message || "Land-cover sampling failed.");
  }

  const samples = parseLandCoverSamples(data, points);
  rememberSamples(cacheKey, samples);
  return samples;
}

/**
 * Fetch the latest annual Sentinel-2 land-cover samples in the date range.
 * Returns null when no annual layer exists in the range.
 */
export async function fetchLandCoverForTransect({
  serviceUrl = SENTINEL_LANDCOVER_SERVICE_URL,
  startDate,
  endDate,
  points,
  signal,
}: {
  serviceUrl?: string;
  startDate: string;
  endDate: string;
  points: TransectPoint[];
  signal?: AbortSignal;
}): Promise<LandCoverFetchResult | null> {
  if (points.length === 0) return null;

  const layers = await queryLandCoverLayers(serviceUrl, signal);
  if (signal?.aborted) {
    throw new DOMException("The land-cover request was cancelled.", "AbortError");
  }

  const layer = selectLatestLandCoverLayer(layers, startDate, endDate);
  if (!layer) return null;

  const samples = await fetchLandCoverSamplesForLayer(
    serviceUrl,
    layer,
    points,
    signal,
  );
  return { year: layer.year, samples };
}

/** Clear the catalog and sample caches (for sign-out or tests). */
export function clearLandCoverCache(): void {
  cachedCatalog = null;
  sampleCache.clear();
}
