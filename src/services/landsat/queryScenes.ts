import esriRequest from "@arcgis/core/request.js";
import type { AnalysisFilters, LandsatScene, LonLat } from "../../types";
import {
  MAX_SCENE_QUERY_PAGES,
  SCENE_QUERY_PAGE_SIZE,
} from "../../config";

export type QueryFeaturesResponse = {
  features?: Array<{ attributes?: Record<string, unknown> | null }>;
  exceededTransferLimit?: boolean;
  error?: { code?: number; message?: string } | null;
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

/** Returns a user-facing validation message, or null when the filters are valid. */
export function validateFilters(filters: AnalysisFilters): string | null {
  if (!filters || typeof filters !== "object") return "Missing filter values.";
  const { startDate, endDate, months, cloudPercent } = filters;
  if (!isValidIsoDate(startDate)) return "Start date must be a valid date.";
  if (!isValidIsoDate(endDate)) return "End date must be a valid date.";
  if (startDate > endDate) return "End date must be on or after the start date.";
  if (!Array.isArray(months) || months.length === 0) {
    return "Select at least one month.";
  }
  if (
    months.some(
      (month) => !Number.isInteger(month) || month < 1 || month > 12,
    )
  ) {
    return "Months must be between 1 (January) and 12 (December).";
  }
  if (
    typeof cloudPercent !== "number" ||
    !Number.isFinite(cloudPercent) ||
    cloudPercent < 0 ||
    cloudPercent > 100
  ) {
    return "Cloud cover must be between 0 and 100%.";
  }
  return null;
}

/** Sorted unique month numbers from the filter, keeping 1-12 only. */
export function normalizeMonths(months: number[]): number[] {
  return [...new Set(months.filter((month) => Number.isInteger(month) && month >= 1 && month <= 12))].sort(
    (a, b) => a - b,
  );
}

/**
 * Build the scene catalog WHERE clause.
 * Landsat 8 + 9 only, Tier 1, inclusive date range, scene cloud cover <= threshold.
 * Tier 1 is encoded by the product ID suffix `_T1`; the service's `category`
 * field is the raster category (1 = Primary) and still includes Tier 2 scenes.
 * `cloudcover` is a fraction 0-1 on the service; the UI value is a percent.
 */
export function buildSceneWhere(filters: AnalysisFilters): string {
  const cloudFraction = Math.max(0, Math.min(1, filters.cloudPercent / 100));
  const clauses = [
    "category = 1",
    "(name LIKE 'LC08%_T1' OR name LIKE 'LC09%_T1')",
    `acquisitiondate >= timestamp '${filters.startDate} 00:00:00'`,
    `acquisitiondate <= timestamp '${filters.endDate} 23:59:59'`,
    `cloudcover <= ${Number(cloudFraction.toFixed(6))}`,
  ];
  const months = normalizeMonths(filters.months ?? []);
  if (months.length > 0 && months.length < 12) {
    clauses.push(
      `EXTRACT(MONTH FROM acquisitiondate) IN (${months.join(", ")})`,
    );
  }
  return clauses.join(" AND ");
}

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

function pickString(
  attributes: Record<string, unknown>,
  keys: string[],
): string | null {
  for (const key of keys) {
    const value = attributes[key];
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return null;
}

/** Parse query features into scenes, deduplicated by objectid and product name. */
export function parseSceneFeatures(
  features: Array<{ attributes?: Record<string, unknown> | null }> | undefined,
): LandsatScene[] {
  if (!features?.length) return [];

  const byObjectId = new Map<number, LandsatScene>();
  for (const feature of features) {
    const attributes = feature.attributes;
    if (!attributes) continue;

    const objectId = pickNumber(attributes, ["objectid", "OBJECTID"]);
    const name = pickString(attributes, ["name", "NAME"]);
    const acquisitionDate = pickNumber(attributes, [
      "acquisitiondate",
      "ACQUISITIONDATE",
    ]);
    if (objectId === null || !name || acquisitionDate === null) continue;

    const cloudCover =
      pickNumber(attributes, ["cloudcover", "CLOUDCOVER"]) ?? 0;

    byObjectId.set(objectId, {
      objectId,
      name,
      acquisitionDate,
      cloudCover,
      category: pickNumber(attributes, ["category", "CATEGORY"]),
      datasetId: pickString(attributes, ["dataset_id", "DATASET_ID"]),
    });
  }

  const seenNames = new Set<string>();
  const scenes: LandsatScene[] = [];
  for (const scene of byObjectId.values()) {
    if (seenNames.has(scene.name)) continue;
    seenNames.add(scene.name);
    scenes.push(scene);
  }

  scenes.sort((a, b) => a.acquisitionDate - b.acquisitionDate);
  return scenes;
}

/**
 * Query the Landsat scene catalog for scenes intersecting the transect polyline.
 * Paginates through all results and deduplicates.
 */
export async function queryScenes(
  serviceUrl: string,
  vertices: LonLat[],
  filters: AnalysisFilters,
  signal?: AbortSignal,
): Promise<LandsatScene[]> {
  const where = buildSceneWhere(filters);
  const geometry = JSON.stringify({
    paths: [vertices.map(([lon, lat]) => [lon, lat])],
    spatialReference: { wkid: 4326 },
  });

  const allFeatures: Array<{ attributes?: Record<string, unknown> | null }> = [];

  for (let page = 0; page < MAX_SCENE_QUERY_PAGES; page++) {
    const query: Record<string, string> = {
      where,
      geometry,
      geometryType: "esriGeometryPolyline",
      inSR: "4326",
      spatialRel: "esriSpatialRelIntersects",
      returnGeometry: "false",
      outFields: "objectid,name,acquisitiondate,cloudcover,category,dataset_id",
      orderByFields: "acquisitiondate",
      resultRecordCount: String(SCENE_QUERY_PAGE_SIZE),
      resultOffset: String(page * SCENE_QUERY_PAGE_SIZE),
      f: "json",
    };

    const response = await esriRequest<QueryFeaturesResponse>(
      `${serviceUrl}/query`,
      {
        query,
        responseType: "json",
        signal,
      },
    );

    const data = response.data;
    if (data?.error) {
      throw new Error(
        data.error.message || "The Landsat scene query failed.",
      );
    }

    const features = data?.features ?? [];
    allFeatures.push(...features);

    if (
      features.length === 0 ||
      !data?.exceededTransferLimit ||
      features.length < SCENE_QUERY_PAGE_SIZE
    ) {
      break;
    }
  }

  return parseSceneFeatures(allFeatures);
}
