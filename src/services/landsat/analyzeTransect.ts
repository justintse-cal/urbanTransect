import type {
  AnalysisFilters,
  AnalysisProgress,
  LonLat,
  TransectPoint,
  TransectPointResult,
} from "../../types";
import {
  DEFAULT_SAMPLE_SPACING_METERS,
  PARTIAL_UPDATE_INTERVAL_MS,
  SCENE_CACHE_MAX_ENTRIES,
  SCENE_REQUEST_CONCURRENCY,
  SCENE_REQUEST_INCREASE_AFTER_SUCCESSES,
  SCENE_REQUEST_MAX_CONCURRENCY,
  SCENE_REQUEST_MIN_CONCURRENCY,
  SCENE_REQUEST_RETRY_DELAY_MS,
} from "../../config";
import { sampleTransect } from "../../lib/transect";
import { queryScenes, validateFilters } from "./queryScenes";
import {
  fetchSceneSamples,
  type SceneSampleResult,
  type SceneSampleTiming,
} from "./samples";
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
  /** Called with throttled partial results while scenes are sampled. */
  onPartial?: (partial: AnalyzeTransectPartial) => void;
  onTiming?: (timing: AnalyzeTransectTiming) => void;
  concurrency?: number;
};

export type AnalyzeTransectResult = {
  points: TransectPoint[];
  results: TransectPointResult[];
  lengthM: number;
  sceneCount: number;
  failedScenes: string[];
};

export type AnalyzeTransectPartial = {
  points: TransectPoint[];
  results: TransectPointResult[];
  lengthM: number;
  sceneCount: number;
  failedScenes: string[];
};

export type AnalyzeTransectTiming = {
  queryMs: number;
  samplingMs: number;
  parseMs: number;
  totalMs: number;
  sceneCount: number;
  cacheHits: number;
  cacheMisses: number;
  partialUpdates: number;
};

type CachedResult = AnalyzeTransectResult;

const resultCache = new Map<string, CachedResult>();
const MAX_RESULT_CACHE_ENTRIES = 12;

/** Per-scene samples, reusable when dates or cloud cover change. */
const sceneCache = new Map<string, SceneSampleResult>();

function now(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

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

function errorStatus(error: unknown): number | null {
  if (typeof error !== "object" || error === null) return null;
  const candidate = error as {
    code?: unknown;
    httpStatus?: unknown;
    status?: unknown;
    details?: { httpStatus?: unknown } | null;
  };
  for (const value of [
    candidate.httpStatus,
    candidate.status,
    candidate.code,
    candidate.details?.httpStatus,
  ]) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

function isCongestionError(error: unknown): boolean {
  const status = errorStatus(error);
  if (status === 429 || (status !== null && status >= 500 && status <= 599)) {
    return true;
  }
  let message = "";
  if (error instanceof Error) {
    message = error.message;
  } else if (typeof error === "object" && error !== null) {
    const candidate = error as { message?: unknown };
    if (typeof candidate.message === "string") message = candidate.message;
  }
  return /\b(429|500|502|503|504)\b|rate limit|too many requests|timeout|temporarily unavailable/i.test(
    message,
  );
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

function pointsCacheKey(points: TransectPoint[]): string {
  return points
    .map((point) => `${point.lon.toFixed(6)},${point.lat.toFixed(6)}`)
    .join(";");
}

function rememberResult(key: string, value: CachedResult): void {
  if (!resultCache.has(key) && resultCache.size >= MAX_RESULT_CACHE_ENTRIES) {
    const oldestKey = resultCache.keys().next().value;
    if (oldestKey !== undefined) resultCache.delete(oldestKey);
  }
  resultCache.delete(key);
  resultCache.set(key, value);
}

function rememberScene(key: string, value: SceneSampleResult): void {
  if (sceneCache.has(key)) sceneCache.delete(key);
  if (sceneCache.size >= SCENE_CACHE_MAX_ENTRIES) {
    const oldestKey = sceneCache.keys().next().value;
    if (oldestKey !== undefined) sceneCache.delete(oldestKey);
  }
  sceneCache.set(key, value);
}

/**
 * Run the full transect analysis:
 *  1. sample the transect at geodesic intervals,
 *  2. query selected Landsat 8/9 Tier 1 scenes intersecting the line,
 *  3. fetch per-scene samples along the transect (LockRaster, one request per scene),
 *  4. reduce valid observations per point into mean and sample SD for NDVI and LST.
 *
 * Scene requests run in a self-adjusting pool. Per-scene samples are cached by
 * service, scene and points, so changing dates or cloud cover reuses them.
 */
export async function analyzeTransect({
  serviceUrl,
  vertices,
  filters,
  spacingMeters = DEFAULT_SAMPLE_SPACING_METERS,
  signal,
  onProgress,
  onPartial,
  onTiming,
  concurrency = SCENE_REQUEST_CONCURRENCY,
}: AnalyzeTransectParams): Promise<AnalyzeTransectResult> {
  const startedAt = now();
  const validationError = validateFilters(filters);
  if (validationError) throw new Error(validationError);

  onProgress?.({ phase: "querying", completed: 0, total: 0 });

  const { points, lengthM } = sampleTransect(vertices, { spacingMeters });
  if (points.length === 0) {
    throw new Error("The transect has no length. Draw a line across the map.");
  }

  const key = cacheKey(serviceUrl, vertices, filters, spacingMeters);
  const cached = resultCache.get(key);
  if (cached) {
    onProgress?.({
      phase: "done",
      completed: cached.sceneCount,
      total: cached.sceneCount,
    });
    onTiming?.({
      queryMs: 0,
      samplingMs: 0,
      parseMs: 0,
      totalMs: now() - startedAt,
      sceneCount: cached.sceneCount,
      cacheHits: 0,
      cacheMisses: 0,
      partialUpdates: 0,
    });
    return cached;
  }

  const queryStartedAt = now();
  const scenes = await queryScenes(serviceUrl, vertices, filters, signal);
  const queryMs = now() - queryStartedAt;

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
    rememberResult(key, result);
    onProgress?.({ phase: "done", completed: 0, total: 0 });
    onTiming?.({
      queryMs,
      samplingMs: 0,
      parseMs: 0,
      totalMs: now() - startedAt,
      sceneCount: 0,
      cacheHits: 0,
      cacheMisses: 0,
      partialUpdates: 0,
    });
    return result;
  }

  const pointKey = pointsCacheKey(points);
  const maxLimit = Math.max(1, SCENE_REQUEST_MAX_CONCURRENCY);
  let activeLimit = Math.max(1, Math.min(concurrency, maxLimit));
  const minLimit = Math.min(SCENE_REQUEST_MIN_CONCURRENCY, activeLimit);
  let successesSinceIncrease = 0;

  let nextIndex = 0;
  let active = 0;
  let completed = 0;
  let cacheHits = 0;
  let cacheMisses = 0;
  let partialUpdates = 0;
  let lastPartialAt = -Infinity;
  const sceneTiming: SceneSampleTiming = { parseMs: 0 };
  const failedScenes: string[] = [];

  const reportProgress = () => {
    onProgress?.({
      phase: "sampling",
      completed,
      total: scenes.length,
    });
  };

  const reportPartial = () => {
    if (!onPartial || signal?.aborted) return;
    const current = now();
    if (
      completed !== 1 &&
      current - lastPartialAt < PARTIAL_UPDATE_INTERVAL_MS
    ) {
      return;
    }
    lastPartialAt = current;
    partialUpdates++;
    onPartial({
      points,
      results: finalizeResults(points, observations),
      lengthM,
      sceneCount: scenes.length,
      failedScenes: [...failedScenes],
    });
  };

  const recordSuccess = () => {
    successesSinceIncrease++;
    if (
      activeLimit < maxLimit &&
      successesSinceIncrease >= SCENE_REQUEST_INCREASE_AFTER_SUCCESSES
    ) {
      activeLimit++;
      successesSinceIncrease = 0;
    }
  };

  const recordCongestion = () => {
    activeLimit = Math.max(minLimit, Math.ceil(activeLimit / 2));
    successesSinceIncrease = 0;
  };

  const fetchCachedScene = async (
    sceneIndex: number,
  ): Promise<SceneSampleResult> => {
    const scene = scenes[sceneIndex];
    const sceneKey = `${serviceUrl}|${scene.objectId}|${pointKey}`;
    const existing = sceneCache.get(sceneKey);
    if (existing) {
      sceneCache.delete(sceneKey);
      sceneCache.set(sceneKey, existing);
      cacheHits++;
      return existing;
    }

    cacheMisses++;
    const result = await fetchSceneSamples(
      serviceUrl,
      scene,
      points,
      signal,
      sceneTiming,
    );
    rememberScene(sceneKey, result);
    return result;
  };

  const runScene = async (sceneIndex: number): Promise<void> => {
    const scene = scenes[sceneIndex];
    let sceneResult: SceneSampleResult | null = null;

    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal?.aborted) throw makeAbortError();
      try {
        sceneResult = await fetchCachedScene(sceneIndex);
        recordSuccess();
        break;
      } catch (error) {
        if (isAbortError(error) || signal?.aborted) throw makeAbortError();
        if (isCongestionError(error)) recordCongestion();
        if (attempt === 0) {
          await wait(SCENE_REQUEST_RETRY_DELAY_MS, signal);
        }
      }
    }

    if (!sceneResult) {
      failedScenes.push(scene.name);
      completed++;
      reportProgress();
      reportPartial();
      return;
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
    reportProgress();
    reportPartial();
  };

  onProgress?.({ phase: "sampling", completed: 0, total: scenes.length });
  const samplingStartedAt = now();

  await new Promise<void>((resolve, reject) => {
    let settled = false;

    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    const pump = () => {
      if (settled) return;
      if (signal?.aborted) {
        fail(makeAbortError());
        return;
      }

      while (active < activeLimit && nextIndex < scenes.length) {
        const sceneIndex = nextIndex++;
        active++;
        void runScene(sceneIndex).then(
          () => {
            if (settled) return;
            active--;
            pump();
            if (active === 0 && nextIndex >= scenes.length) {
              settled = true;
              resolve();
            }
          },
          (error: unknown) => {
            active--;
            fail(error);
          },
        );
      }

      if (active === 0 && nextIndex >= scenes.length && !settled) {
        settled = true;
        resolve();
      }
    };

    pump();
  });

  if (signal?.aborted) throw makeAbortError();

  const samplingMs = now() - samplingStartedAt;
  const results = finalizeResults(points, observations);
  const result: AnalyzeTransectResult = {
    points,
    results,
    lengthM,
    sceneCount: scenes.length,
    failedScenes,
  };

  if (failedScenes.length === 0) rememberResult(key, result);
  onProgress?.({
    phase: "done",
    completed: scenes.length,
    total: scenes.length,
  });
  onTiming?.({
    queryMs,
    samplingMs,
    parseMs: sceneTiming.parseMs,
    totalMs: now() - startedAt,
    sceneCount: scenes.length,
    cacheHits,
    cacheMisses,
    partialUpdates,
  });
  return result;
}

/** Visible for tests. Clears both final-result and per-scene caches. */
export function clearAnalysisCache(): void {
  resultCache.clear();
  sceneCache.clear();
}
