import type { Stat, TransectPointResult } from "../types";

export type AxisRange = {
  min: number;
  max: number;
};

export type AxisRangeOptions = {
  fallback: AxisRange;
  /** Minimum data span used when sizing the axis. */
  minSpan?: number;
  /** Padding as a share of the data span. */
  paddingRatio?: number;
  /** Minimum padding in data units. */
  minPadding?: number;
  /** Optional fixed range to keep when all plotted values fall inside it. */
  baseRange?: AxisRange;
};

function niceStep(span: number): number {
  if (!Number.isFinite(span) || span <= 0) return 1;
  const raw = span / 5;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const normalized = raw / magnitude;
  const nice = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return nice * magnitude;
}

/**
 * Fit an axis to all plotted values: each mean and its mean ± SD bounds.
 * Returns the fallback when no plotted values exist.
 */
export function computeAxisRange(
  stats: Array<Pick<Stat, "mean" | "sd">>,
  options: AxisRangeOptions,
): AxisRange {
  const {
    fallback,
    minSpan = 0,
    paddingRatio = 0.08,
    minPadding = 0,
    baseRange,
  } = options;

  let low = Infinity;
  let high = -Infinity;
  let hasValue = false;

  for (const stat of stats) {
    const mean = stat.mean;
    if (mean === null || !Number.isFinite(mean)) continue;
    const sd =
      stat.sd !== null && Number.isFinite(stat.sd) ? Math.abs(stat.sd) : 0;
    hasValue = true;
    low = Math.min(low, mean - sd, mean);
    high = Math.max(high, mean + sd, mean);
  }

  if (!hasValue) return fallback;

  if (baseRange && low >= baseRange.min && high <= baseRange.max) {
    return { ...baseRange };
  }
  if (baseRange) {
    low = Math.min(low, baseRange.min);
    high = Math.max(high, baseRange.max);
  }

  const span = Math.max(high - low, minSpan);
  const padding = Math.max(span * paddingRatio, minPadding);
  const step = niceStep(span + padding * 2);

  return {
    min: Math.floor((low - padding) / step) * step,
    max: Math.ceil((high + padding) / step) * step,
  };
}

/** Upper limit for the LST axis in degrees Celsius. */
export const MAX_LST_AXIS_CELSIUS = 50;

/**
 * Fit the LST axis to the full plotted range: mean line and mean ± 1 SD band.
 * The axis top is capped at 50 °C.
 */
export function computeLstAxisRange(
  results: Array<Pick<TransectPointResult, "lstCelsius">>,
): AxisRange {
  const range = computeAxisRange(
    results.map((result) => result.lstCelsius),
    {
      fallback: { min: 0, max: 40 },
      minSpan: 4,
      paddingRatio: 0.25,
      minPadding: 1.5,
    },
  );
  if (range.max <= MAX_LST_AXIS_CELSIUS) return range;
  return {
    min: Math.min(range.min, MAX_LST_AXIS_CELSIUS - 1),
    max: MAX_LST_AXIS_CELSIUS,
  };
}

/** Fixed NDVI axis limits. */
export const NDVI_AXIS_MIN = -1;
export const NDVI_AXIS_MAX = 1;

/**
 * Cap the NDVI axis at the valid NDVI range, -1 to 1.
 */
export function computeNdviAxisRange(
  _results: Array<Pick<TransectPointResult, "ndvi">>,
): AxisRange {
  return { min: NDVI_AXIS_MIN, max: NDVI_AXIS_MAX };
}
