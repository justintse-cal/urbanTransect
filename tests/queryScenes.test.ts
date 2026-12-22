import { describe, expect, it } from "vitest";
import {
  buildSceneWhere,
  parseSceneFeatures,
  validateFilters,
} from "../src/services/landsat/queryScenes";
import type { AnalysisFilters } from "../src/types";

const validFilters: AnalysisFilters = {
  startDate: "2021-01-01",
  endDate: "2026-01-01",
  months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  cloudPercent: 20,
};

describe("validateFilters", () => {
  it("accepts the defaults", () => {
    expect(validateFilters(validFilters)).toBeNull();
  });

  it("rejects malformed, impossible or reversed dates", () => {
    expect(
      validateFilters({ ...validFilters, startDate: "2021/01/01" }),
    ).toMatch(/Start date/);
    expect(
      validateFilters({ ...validFilters, endDate: "2026-02-30" }),
    ).toMatch(/End date/);
    expect(
      validateFilters({
        ...validFilters,
        startDate: "2026-01-02",
        endDate: "2026-01-01",
      }),
    ).toMatch(/on or after/);
  });

  it("rejects missing or invalid months", () => {
    expect(validateFilters({ ...validFilters, months: [] })).toMatch(
      /at least one month/,
    );
    expect(validateFilters({ ...validFilters, months: [0] })).toMatch(
      /Months must be/,
    );
    expect(validateFilters({ ...validFilters, months: [13] })).toMatch(
      /Months must be/,
    );
    expect(validateFilters({ ...validFilters, months: [1.5] })).toMatch(
      /Months must be/,
    );
    expect(validateFilters({ ...validFilters, months: [1, 12] })).toBeNull();
  });

  it("rejects out-of-range cloud cover", () => {
    expect(validateFilters({ ...validFilters, cloudPercent: -1 })).toMatch(
      /Cloud cover/,
    );
    expect(validateFilters({ ...validFilters, cloudPercent: 101 })).toMatch(
      /Cloud cover/,
    );
    expect(
      validateFilters({ ...validFilters, cloudPercent: Number.NaN }),
    ).toMatch(/Cloud cover/);
  });
});

describe("buildSceneWhere", () => {
  it("builds the Landsat 8/9 Tier 1 date and cloud filter", () => {
    const where = buildSceneWhere(validFilters);
    expect(where).toContain("category = 1");
    expect(where).toContain("name LIKE 'LC08%_T1' OR name LIKE 'LC09%_T1'");
    expect(where).toContain(
      "acquisitiondate >= timestamp '2021-01-01 00:00:00'",
    );
    expect(where).toContain(
      "acquisitiondate <= timestamp '2026-01-01 23:59:59'",
    );
    expect(where).toContain("cloudcover <= 0.2");
  });

  it("adds a month clause only when some months are excluded", () => {
    expect(buildSceneWhere(validFilters)).not.toContain("EXTRACT");
    const where = buildSceneWhere({
      ...validFilters,
      months: [7, 1, 7, 12],
    });
    expect(where).toContain(
      "EXTRACT(MONTH FROM acquisitiondate) IN (1, 7, 12)",
    );
  });

  it("converts percent thresholds to fractions", () => {
    expect(buildSceneWhere({ ...validFilters, cloudPercent: 0 })).toContain(
      "cloudcover <= 0",
    );
    expect(buildSceneWhere({ ...validFilters, cloudPercent: 35 })).toContain(
      "cloudcover <= 0.35",
    );
    expect(buildSceneWhere({ ...validFilters, cloudPercent: 100 })).toContain(
      "cloudcover <= 1",
    );
  });
});

describe("parseSceneFeatures", () => {
  it("parses attributes, deduplicates objectid and name, sorts by date", () => {
    const scenes = parseSceneFeatures([
      {
        attributes: {
          objectid: 2,
          name: "LC09_L2SP_122_044_20240102_20240104_02_T1",
          acquisitiondate: 1704153600000,
          cloudcover: 0.1,
          category: 1,
          dataset_id: "landsat9",
        },
      },
      {
        attributes: {
          objectid: 1,
          name: "LC08_L2SP_122_044_20231201_20231203_02_T1",
          acquisitiondate: 1701388800000,
          cloudcover: 0.05,
          category: 1,
          dataset_id: "landsat8",
        },
      },
      // Duplicate objectid should be ignored / overwritten by id.
      {
        attributes: {
          objectid: 1,
          name: "LC08_L2SP_122_044_20231201_20231203_02_T1",
          acquisitiondate: 1701388800000,
          cloudcover: 0.05,
          category: 1,
        },
      },
      // Duplicate product name with another objectid should be dropped.
      {
        attributes: {
          objectid: 3,
          name: "LC09_L2SP_122_044_20240102_20240104_02_T1",
          acquisitiondate: 1704153600000,
          cloudcover: 0.1,
          category: 1,
        },
      },
      // Missing required attributes should be skipped.
      { attributes: { name: "LC08_missing_objectid" } },
      {},
    ]);

    expect(scenes).toHaveLength(2);
    expect(scenes.map((scene) => scene.objectId)).toEqual([1, 2]);
    expect(scenes[0]).toMatchObject({
      name: "LC08_L2SP_122_044_20231201_20231203_02_T1",
      cloudCover: 0.05,
      category: 1,
    });
    expect(scenes[1].datasetId).toBe("landsat9");
  });
});
