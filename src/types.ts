export type LonLat = [number, number];

/**
 * Mean and sample standard deviation (n − 1) of the valid observations at
 * one point. Both are null when there are no observations.
 */
export type Stat = {
  mean: number | null;
  sd: number | null;
};

export type TransectPoint = {
  index: number;
  lon: number;
  lat: number;
  distanceM: number;
};

export type TransectPointResult = TransectPoint & {
  ndvi: Stat;
  lstCelsius: Stat;
};

export type AnalysisFilters = {
  /** ISO yyyy-mm-dd */
  startDate: string;
  /** ISO yyyy-mm-dd */
  endDate: string;
  /** Months to keep, 1 (January) to 12 (December). */
  months: number[];
  /** 0-100 */
  cloudPercent: number;
};

export type LandsatScene = {
  objectId: number;
  name: string;
  /** Epoch milliseconds */
  acquisitionDate: number;
  /** Scene cloud cover as returned by the service (fraction 0-1). */
  cloudCover: number;
  category: number | null;
  datasetId: string | null;
};

export type AnalysisPhase = "querying" | "sampling" | "done";

export type AnalysisProgress = {
  phase: AnalysisPhase;
  completed: number;
  total: number;
};

export type AnalysisStatus = "idle" | "running" | "success" | "error";

export type AnalysisState = {
  status: AnalysisStatus;
  points: TransectPoint[];
  results: TransectPointResult[];
  sceneCount: number;
  failedScenes: string[];
  lengthM: number;
  progress: AnalysisProgress;
  error: string | null;
};

/** One land-cover sample at a transect point. Null code means No Data. */
export type LandCoverSample = {
  pointIndex: number;
  code: number | null;
};

export type LandCoverState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "none" }
  | { status: "ready"; year: number; samples: LandCoverSample[] }
  | { status: "error"; error: string };
