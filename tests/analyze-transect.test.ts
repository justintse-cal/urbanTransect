import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AnalysisFilters,
  LandsatScene,
  LonLat,
} from "../src/types";

vi.mock("../src/services/landsat/queryScenes", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../src/services/landsat/queryScenes")
    >();
  return { ...actual, queryScenes: vi.fn() };
});

vi.mock("../src/services/landsat/samples", () => ({
  fetchSceneSamples: vi.fn(),
}));

import {
  analyzeTransect,
  clearAnalysisCache,
  type AnalyzeTransectPartial,
  type AnalyzeTransectTiming,
} from "../src/services/landsat/analyzeTransect";
import { queryScenes } from "../src/services/landsat/queryScenes";
import { fetchSceneSamples } from "../src/services/landsat/samples";

const queryScenesMock = vi.mocked(queryScenes);
const fetchSceneSamplesMock = vi.mocked(fetchSceneSamples);

const vertices: LonLat[] = [
  [114.17, 22.3],
  [114.18, 22.3],
];

const filters: AnalysisFilters = {
  startDate: "2021-01-01",
  endDate: "2026-01-01",
  cloudPercent: 20,
};

function scene(objectId: number): LandsatScene {
  return {
    objectId,
    name: `scene-${objectId}`,
    acquisitionDate: objectId,
    cloudCover: 0.1,
    category: 1,
    datasetId: null,
  };
}

function samplesFor(sceneId: number) {
  if (sceneId === 1) {
    return {
      observations: [
        { pointIndex: 0, ndvi: 0.2, lstCelsius: 30 },
        { pointIndex: 1, ndvi: 0.4, lstCelsius: 32 },
      ],
    };
  }
  if (sceneId === 2) {
    return {
      observations: [
        { pointIndex: 0, ndvi: 0.4, lstCelsius: 34 },
        { pointIndex: 1, ndvi: 0.6, lstCelsius: 36 },
      ],
    };
  }
  return {
    observations: [{ pointIndex: 0, ndvi: 0.6, lstCelsius: 38 }],
  };
}

beforeEach(() => {
  clearAnalysisCache();
  queryScenesMock.mockReset();
  fetchSceneSamplesMock.mockReset();
});

describe("analyzeTransect sampling pool", () => {
  it("respects concurrency, aggregates mean/SD, and sends partial results", async () => {
    queryScenesMock.mockResolvedValue([scene(1), scene(2), scene(3)]);

    let active = 0;
    let maxActive = 0;
    fetchSceneSamplesMock.mockImplementation(async (_url, currentScene) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      return samplesFor(currentScene.objectId);
    });

    const partials: AnalyzeTransectPartial[] = [];
    const timings: AnalyzeTransectTiming[] = [];
    const result = await analyzeTransect({
      serviceUrl: "https://example.test/Landsat",
      vertices,
      filters,
      spacingMeters: 100,
      concurrency: 2,
      onPartial: (partial) => partials.push(partial),
      onTiming: (timing) => timings.push(timing),
    });

    expect(maxActive).toBe(2);
    expect(result.sceneCount).toBe(3);
    expect(result.failedScenes).toEqual([]);

    expect(result.results[0].ndvi.mean).toBeCloseTo(0.4, 10);
    expect(result.results[0].ndvi.sd).toBeCloseTo(0.2, 10);
    expect(result.results[0].lstCelsius.mean).toBe(34);
    expect(result.results[0].lstCelsius.sd).toBeCloseTo(4, 10);

    expect(result.results[1].ndvi.mean).toBeCloseTo(0.5, 10);
    expect(result.results[1].ndvi.sd).toBeCloseTo(Math.sqrt(0.02), 10);
    expect(result.results[2].ndvi.mean).toBeNull();

    expect(partials.length).toBeGreaterThan(0);
    expect(partials[partials.length - 1].sceneCount).toBe(3);
    expect(timings[0].cacheMisses).toBe(3);
    expect(timings[0].cacheHits).toBe(0);
    expect(timings[0].sceneCount).toBe(3);
  });

  it("reuses per-scene samples when filters change on the same points", async () => {
    queryScenesMock.mockResolvedValue([scene(1), scene(2)]);
    fetchSceneSamplesMock.mockImplementation(async (_url, currentScene) =>
      samplesFor(currentScene.objectId),
    );

    await analyzeTransect({
      serviceUrl: "https://example.test/Landsat",
      vertices,
      filters,
      spacingMeters: 100,
    });
    expect(fetchSceneSamplesMock).toHaveBeenCalledTimes(2);

    fetchSceneSamplesMock.mockClear();
    const timings: AnalyzeTransectTiming[] = [];
    const second = await analyzeTransect({
      serviceUrl: "https://example.test/Landsat",
      vertices,
      filters: { ...filters, cloudPercent: 30 },
      spacingMeters: 100,
      onTiming: (timing) => timings.push(timing),
    });

    expect(fetchSceneSamplesMock).not.toHaveBeenCalled();
    expect(second.results[0].ndvi.mean).toBeCloseTo(0.3, 10);
    expect(timings[0].cacheHits).toBe(2);
    expect(timings[0].cacheMisses).toBe(0);
  });
});
