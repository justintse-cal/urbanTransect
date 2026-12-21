export const DEFAULT_SERVICE_URL =
  "https://landsat.imagery1.arcgis.com/arcgis/rest/services/LandsatC2L2/ImageServer";

function normalizeUrl(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

/** Direct Living Atlas service URL, used in OAuth sign-in mode. */
export const LANDSAT_ORIGINAL_SERVICE_URL = normalizeUrl(
  import.meta.env.LANDSAT_LEVEL_2_ORIGINAL_SERVICE_URL || DEFAULT_SERVICE_URL,
);

/**
 * Optional ArcGIS hosted proxy URL (proxy mode). When set, Landsat requests go
 * through this public proxy and app users do not need to sign in.
 */
export const LANDSAT_PROXY_SERVICE_URL =
  normalizeUrl(import.meta.env.LANDSAT_LEVEL_2_PROXY_SERVICE_URL || "") ||
  null;

export const USES_SERVICE_PROXY = LANDSAT_PROXY_SERVICE_URL !== null;

export const LANDSAT_SERVICE_URL =
  LANDSAT_PROXY_SERVICE_URL ?? LANDSAT_ORIGINAL_SERVICE_URL;

/** Public OAuth Client ID (never the Client Secret). */
export const ARCGIS_CLIENT_ID =
  import.meta.env.VITE_ARCGIS_CLIENT_ID || "PCiGM2uWAuQgRKe8";

export const ARCGIS_PORTAL_URL = "https://www.arcgis.com";

export const DEFAULT_FILTERS = {
  startDate: "2021-01-01",
  endDate: "2026-01-01",
  cloudPercent: 20,
} as const;

export const HONG_KONG_VIEW = {
  center: [114.17, 22.32] as [number, number],
  zoom: 11,
};

/**
 * Sample spacing along the transect (metres). Defaults to 30 m, the spatial
 * resolution of Landsat 8/9 OLI/TIRS Level-2 bands.
 */
export const DEFAULT_SAMPLE_SPACING_METERS = 30;
export const MIN_SAMPLE_SPACING_METERS = 30;
export const MAX_SAMPLE_SPACING_METERS = 300;
export const SAMPLE_SPACING_STEP_METERS = 10;
export const MIN_SAMPLE_POINTS = 30;
export const MAX_SAMPLE_POINTS = 400;

/** Debounce before automatically rerunning on date / cloud-cover changes (ms). */
export const FILTER_DEBOUNCE_MS = 450;
/** Debounce for the cloud-cover slider (ms). */
export const SLIDER_DEBOUNCE_MS = 150;

export const SCENE_REQUEST_CONCURRENCY = 8;
export const SCENE_REQUEST_MIN_CONCURRENCY = 2;
export const SCENE_REQUEST_MAX_CONCURRENCY = 10;
export const SCENE_REQUEST_INCREASE_AFTER_SUCCESSES = 8;
export const SCENE_REQUEST_RETRY_DELAY_MS = 300;
/** Maximum per-scene sample results kept in memory for reuse across filter changes. */
export const SCENE_CACHE_MAX_ENTRIES = 300;
/** Minimum time between partial chart updates while scenes are sampled (ms). */
export const PARTIAL_UPDATE_INTERVAL_MS = 250;
export const MAX_SCENE_QUERY_PAGES = 20;
export const SCENE_QUERY_PAGE_SIZE = 1000;

/** Test / verification transect in Kowloon, Hong Kong: Star Ferry → Lion Rock Park. */
export const HONG_KONG_TEST_TRANSECT: [number, number][] = [
  [114.1684, 22.2937],
  [114.187, 22.351],
];
