/**
 * Band layout and unit helpers for the Landsat Collection 2 Level-2 image service.
 *
 * `getSamples` returns all 10 bands in this fixed order:
 *   1 Coastal, 2 Blue, 3 Green, 4 Red, 5 NIR, 6 SWIR1, 7 SWIR2,
 *   8 Pixel QA, 9 Surface Temperature (Kelvin), 10 Surface Temperature QA.
 * Band assignments are fixed and not user configurable.
 */

export const BAND_NUMBER = {
  red: 4,
  nir: 5,
  pixelQa: 8,
  surfaceTemp: 9,
  surfaceTempQa: 10,
} as const;

/** Zero-based positions in a `getSamples` band value array. */
export const BAND_INDEX = {
  red: 3, // Band 4 — Red
  nir: 4, // Band 5 — NIR
  pixelQa: 7, // Band 8 — Pixel QA
  surfaceTemp: 8, // Band 9 — Surface Temperature (Kelvin)
  surfaceTempQa: 9, // Band 10 — Surface Temperature QA (uncertainty, Kelvin)
} as const;

export const MIN_BAND_VALUES = 10;

/** Pixel QA bits excluded from observations (Fill, Dilated cloud, Cirrus, Cloud, Cloud shadow). */
export const QA_INVALID_MASK = 0b11111;

/** USGS Collection 2 Level-2 scale / offset coefficients. */
export const SR_SCALE = 0.0000275;
export const SR_OFFSET = -0.2;
export const ST_SCALE = 0.00341802;
export const ST_OFFSET_KELVIN = 149.0;
/** ST QA stores uncertainty in Kelvin with a 0.01 scale factor. */
export const ST_QA_SCALE = 0.01;

export const KELVIN_OFFSET = 273.15;

/** Parse a getSamples `value` string (space- or comma-separated band values) into numbers. */
export function parseBandValues(value: unknown): number[] | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? [value] : null;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  // The Landsat image service returns bands separated by spaces; accept commas too.
  const tokens = trimmed.includes(",") ? trimmed.split(",") : trimmed.split(/\s+/);
  const values: number[] = [];
  for (const token of tokens) {
    const t = token.trim();
    if (!t) return null;
    const n = Number(t);
    if (!Number.isFinite(n)) return null;
    values.push(n);
  }
  return values;
}

/**
 * True when raw DNs (rather than scaled surface reflectance) were returned.
 * Scaled reflectance is roughly -0.2 .. 1.6; raw Landsat DNs are >= ~7000.
 */
export function looksLikeRawReflectance(red: number, nir: number): boolean {
  return Math.max(Math.abs(red), Math.abs(nir)) > 10;
}

export function toSurfaceReflectance(value: number, rawDn: boolean): number {
  return rawDn ? value * SR_SCALE + SR_OFFSET : value;
}

/**
 * Convert a surface-temperature band value to Kelvin.
 * Scaled values are already Kelvin (~150-380 K); raw DNs are > 1000.
 */
export function toSurfaceTempKelvin(value: number): number {
  return value > 1000 ? value * ST_SCALE + ST_OFFSET_KELVIN : value;
}
