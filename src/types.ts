export type LonLat = [number, number];

/** Min / median / max of the valid observations at one point. Null when there are no observations. */
export type Stat = {
  min: number | null;
  median: number | null;
  max: number | null;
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
