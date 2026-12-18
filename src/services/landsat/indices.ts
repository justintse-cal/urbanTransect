import {
  BAND_INDEX,
  KELVIN_OFFSET,
  MIN_BAND_VALUES,
  QA_INVALID_MASK,
  ST_QA_SCALE,
  looksLikeRawReflectance,
  toSurfaceReflectance,
  toSurfaceTempKelvin,
} from "./bands";

export type IndexValues = {
  ndvi: number | null;
  lstCelsius: number | null;
};

export const EMPTY_INDEX_VALUES: IndexValues = {
  ndvi: null,
  lstCelsius: null,
};

/** True when the Pixel QA band (Band 8) has none of the rejected low bits set. */
export function isPixelQaValid(qa: number | null | undefined): boolean {
  if (typeof qa !== "number" || !Number.isFinite(qa) || qa < 0) return false;
  return (Math.trunc(qa) & QA_INVALID_MASK) === 0;
}

/**
 * True when the Surface Temperature QA band (Band 10) is usable: a positive,
 * finite uncertainty (Kelvin, 0.01 scale). Zero / fill (-9999) means no ST data.
 */
export function isSurfaceTempQaValid(
  qa: number | null | undefined,
): boolean {
  if (typeof qa !== "number" || !Number.isFinite(qa) || qa <= 0) return false;
  return Number.isFinite(qa * ST_QA_SCALE);
}

/**
 * Derive NDVI and LST (°C) from one sampled pixel's fixed band layout:
 *   NDVI = (Band 5 NIR − Band 4 Red) / (Band 5 NIR + Band 4 Red)
 *   LST(°C) = Band 9 Surface Temperature (Kelvin) − 273.15
 * Pixel QA (Band 8) masks both indices. LST additionally requires valid
 * Surface Temperature QA (Band 10). Index validity is independent otherwise.
 */
export function deriveIndices(values: number[] | null | undefined): IndexValues {
  if (!values || values.length < MIN_BAND_VALUES) return { ...EMPTY_INDEX_VALUES };

  const red = values[BAND_INDEX.red];
  const nir = values[BAND_INDEX.nir];
  const qa = values[BAND_INDEX.pixelQa];
  const surfaceTemp = values[BAND_INDEX.surfaceTemp];
  const surfaceTempQa = values[BAND_INDEX.surfaceTempQa];

  if (!isPixelQaValid(qa)) return { ...EMPTY_INDEX_VALUES };

  let ndvi: number | null = null;
  if (Number.isFinite(red) && Number.isFinite(nir)) {
    const rawDn = looksLikeRawReflectance(red, nir);
    const redSr = toSurfaceReflectance(red, rawDn);
    const nirSr = toSurfaceReflectance(nir, rawDn);
    const denominator = nirSr + redSr;
    if (Number.isFinite(denominator) && Math.abs(denominator) > 1e-12) {
      const value = (nirSr - redSr) / denominator;
      if (Number.isFinite(value)) ndvi = value;
    }
  }

  let lstCelsius: number | null = null;
  if (
    isSurfaceTempQaValid(surfaceTempQa) &&
    Number.isFinite(surfaceTemp)
  ) {
    const kelvin = toSurfaceTempKelvin(surfaceTemp);
    if (Number.isFinite(kelvin)) {
      const celsius = kelvin - KELVIN_OFFSET;
      if (Number.isFinite(celsius)) lstCelsius = celsius;
    }
  }

  return { ndvi, lstCelsius };
}
