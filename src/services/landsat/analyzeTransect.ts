import type {
  AnalysisFilters,
  AnalysisProgress,
  LonLat,
  TransectPoint,
  TransectPointResult,
} from "../../types";
import {
  DEFAULT_SAMPLE_SPACING_METERS,
  SCENE_REQUEST_CONCURRENCY,
  SCENE_REQUEST_RETRY_DELAY_MS,
} from "../../config";
import { sampleTransect } from "../../lib/transect";
import { queryScenes, validateFilters } from "./queryScenes";
import { fetchSceneSamples } from "./samples";
import {
  addObservation,
  createPointObservations,
  finalizeResults,
} from "./composite";

export type AnalyzeTransectParams = {
  serviceUrl: string;
  vertices: LonLat[];
  filters: AnalysisFilters;
  /** Target distance between sample points along the transect (metres). */
  spacingMeters?: number;
  signal?: AbortSignal;
  onProgress?: (progress: AnalysisProgress) => void;
  concurrency?: number;
};

export type AnalyzeTransectResult = {
  points: TransectPoint[];
  results: TransectPointResult[];
  lengthM: number;
  sceneCount: number;
  failedScenes: string[];
};

type CachedResult = AnalyzeTransectResult;

const cache = new Map<string, CachedResult>();
const MAX_CACHE_ENTRIES = 12;

function makeAbortError(): Error {
  if (typeof DOMException !== "undefined") {
    return new DOMException("The analysis was cancelled.", "AbortError");
  }
  const error = new Error("The analysis was cancelled.");
  error.name = "AbortError";
  return error;
}

export function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: string }).name === "AbortError"
  );
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(makeAbortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(makeAbortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function cacheKey(
  serviceUrl: string,
  vertices: LonLat[],
  filters: AnalysisFilters,
  spacingMeters: number,
): string {
  const rounded = vertices
    .map(([lon, lat]) => `${lon.toFixed(6)},${lat.toFixed(6)}`)
    .join(";");
  return [
    serviceUrl,
    rounded,
    filters.startDate,
    filters.endDate,
    filters.cloudPercent,
    spacingMeters,
  ].join("|");
}

function remember(key: string, value: CachedResult): void {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, value);
}

/**
 * Run the full transect analysis:
 *  1. sample the transect at geodesic intervals,
 *  2. query selected Landsat 8/9 Tier 1 scenes intersecting the line,
 *  3. fetch per-scene samples along the transect (LockRaster, one request per scene),
 *  4. reduce valid observations per point into min / median / max for NDVI and LST.
 */
export async function analyzeTransect({
  serviceUrl,
  vertices,
  filters,
  spacingMeters = DEFAULT_SAMPLE_SPACING_METERS,
  signal,
  onProgress,
  concurrency = SCENE_REQUEST_CONCURRENCY,
}: AnalyzeTransectParams): Promise<AnalyzeTransectResult> {
  const validationError = validateFilters(filters);
  if (validationError) throw new Error(validationError);

  onProgress?.({ phase: "querying", completed: 0, total: 0 });

  const { points, lengthM } = sampleTransect(vertices, { spacingMeters });
  if (points.length === 0) {
    throw new Error("The transect has no length. Draw a line across the map.");
  }

  const key = cacheKey(serviceUrl, vertices, filters, spacingMeters);
  const cached = cache.get(key);
  if (cached) {
    onProgress?.({ phase: "done", completed: cached.sceneCount, total: cached.sceneCount });
    return cached;
  }

  const scenes = await queryScenes(serviceUrl, vertices, filters, signal);

  if (signal?.aborted) throw makeAbortError();

  const observations = createPointObservations(points.length);

  if (scenes.length === 0) {
    const result: AnalyzeTransectResult = {
      points,
      results: finalizeResults(points, observations),
      lengthM,
      sceneCount: 0,
      failedScenes: [],
    };
    remember(key, result);
    onProgress?.({ phase: "done", completed: 0, total: 0 });
    return result;
  }

  let nextIndex = 0;
  let completed = 0;
  const failedScenes: string[] = [];

  onProgress?.({ phase: "sampling", completed: 0, total: scenes.length });

  const worker = async (): Promise<void> => {
    for (;;) {
      if (signal?.aborted) throw makeAbortError();
      const index = nextIndex++;
      if (index >= scenes.length) return;
      const scene = scenes[index];

      let sceneResult;
      try {
        sceneResult = await fetchSceneSamples(serviceUrl, scene, points, signal);
      } catch (error) {
        if (isAbortError(error) || signal?.aborted) throw makeAbortError();
        try {
          await wait(SCENE_REQUEST_RETRY_DELAY_MS, signal);
          sceneResult = await fetchSceneSamples(serviceUrl, scene, points, signal);
        } catch (retryError) {
          if (isAbortError(retryError) || signal?.aborted) throw makeAbortError();
          failedScenes.push(scene.name);
          completed++;
          onProgress?.({ phase: "sampling", completed, total: scenes.length });
          continue;
        }
      }

      for (const observation of sceneResult.observations) {
        addObservation(
          observations,
          observation.pointIndex,
          observation.ndvi,
          observation.lstCelsius,
        );
      }
      completed++;
      onProgress?.({ phase: "sampling", completed, total: scenes.length });
    }
  };

  const workerCount = Math.max(1, Math.min(concurrency, scenes.length));
  await Promise.all(
    Array.from({ length: workerCount }, () => worker()),
  );

  if (signal?.aborted) throw makeAbortError();

  const results = finalizeResults(points, observations);
  const result: AnalyzeTransectResult = {
    points,
    results,
    lengthM,
    sceneCount: scenes.length,
    failedScenes,
  };

  if (failedScenes.length === 0) remember(key, result);
  onProgress?.({ phase: "done", completed: scenes.length, total: scenes.length });
  return result;
}

/** Visible for tests. */
export function clearAnalysisCache(): void {
  cache.clear();
}
