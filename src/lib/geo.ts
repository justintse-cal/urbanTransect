import type { LonLat } from "../types";

const WEB_MERCATOR_RADIUS = 6378137;
export const EARTH_RADIUS_METERS = 6371008.8;

export type SpatialReferenceLike = {
  wkid?: number | null;
  latestWkid?: number | null;
  isWebMercator?: boolean | null;
  isWGS84?: boolean | null;
} | null | undefined;

/** Convert Web Mercator (EPSG:3857 / 102100) metres to [longitude, latitude] degrees. */
export function webMercatorToLonLat(x: number, y: number): LonLat {
  const lon = (x / WEB_MERCATOR_RADIUS) * (180 / Math.PI);
  const lat =
    (2 * Math.atan(Math.exp(y / WEB_MERCATOR_RADIUS)) - Math.PI / 2) *
    (180 / Math.PI);
  return [lon, lat];
}

/** Convert [longitude, latitude] degrees to Web Mercator metres. */
export function lonLatToWebMercator(lon: number, lat: number): [number, number] {
  const x = (lon * Math.PI * WEB_MERCATOR_RADIUS) / 180;
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const y =
    WEB_MERCATOR_RADIUS *
    Math.log(Math.tan(Math.PI / 4 + (clampedLat * Math.PI) / 360));
  return [x, y];
}

function isGeographic(sr: SpatialReferenceLike): boolean {
  if (!sr) return false;
  if (sr.isWGS84) return true;
  return (
    sr.wkid === 4326 || sr.latestWkid === 4326 || sr.wkid === 4269
  );
}

/** Convert a polyline path (view or WGS84 coordinates) to a WGS84 lon/lat path. */
export function toLonLatPath(
  path: number[][] | null | undefined,
  spatialReference?: SpatialReferenceLike,
): LonLat[] {
  if (!path || path.length === 0) return [];
  const geographic = isGeographic(spatialReference);
  return path.map(([x, y]) =>
    geographic ? [x, y] : webMercatorToLonLat(x, y),
  );
}

/**
 * Great-circle distance between two lon/lat positions in metres (haversine).
 * Adequate geodesic approximation at transect scales (kilometres).
 */
export function haversineMeters(a: LonLat, b: LonLat): number {
  const toRad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toRad;
  const dLon = (b[0] - a[0]) * toRad;
  const lat1 = a[1] * toRad;
  const lat2 = b[1] * toRad;
  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type PolylineMetrics = {
  lengthM: number;
  midpoint: LonLat | null;
};

/** Total geodesic length and the point halfway along a lon/lat polyline. */
export function polylineMetrics(vertices: LonLat[]): PolylineMetrics {
  if (vertices.length < 2) return { lengthM: 0, midpoint: null };

  const segmentLengths: number[] = [];
  let lengthM = 0;
  for (let i = 1; i < vertices.length; i++) {
    const segmentLength = haversineMeters(vertices[i - 1], vertices[i]);
    segmentLengths.push(segmentLength);
    lengthM += segmentLength;
  }

  if (lengthM <= 0) {
    return { lengthM: 0, midpoint: [vertices[0][0], vertices[0][1]] };
  }

  let remaining = lengthM / 2;
  for (let i = 0; i < segmentLengths.length; i++) {
    const segmentLength = segmentLengths[i];
    if (remaining <= segmentLength || i === segmentLengths.length - 1) {
      const t =
        segmentLength > 0
          ? Math.max(0, Math.min(1, remaining / segmentLength))
          : 0;
      const start = vertices[i];
      const end = vertices[i + 1];
      return {
        lengthM,
        midpoint: [
          start[0] + (end[0] - start[0]) * t,
          start[1] + (end[1] - start[1]) * t,
        ],
      };
    }
    remaining -= segmentLength;
  }

  const last = vertices[vertices.length - 1];
  return { lengthM, midpoint: [last[0], last[1]] };
}

/** Format a length in metres as text: metres below 1 km, kilometres above. */
export function formatDistanceMeters(lengthM: number): string {
  if (!Number.isFinite(lengthM) || lengthM <= 0) return "0 m";
  if (lengthM >= 1000) return `${(lengthM / 1000).toFixed(2)} km`;
  return `${Math.round(lengthM)} m`;
}
