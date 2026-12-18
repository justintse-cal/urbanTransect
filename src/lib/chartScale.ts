import type { TransectPointResult } from "../types";

export type AxisRange = {
  min: number;
  max: number;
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
 * Fit the LST axis to the median profile with padding instead of the full
 * min–max envelope. A few extreme scene values (for example bad surface
 * temperature retrievals) would otherwise stretch the axis so far that the
 * median temperature line looks flat.
 */
export function computeLstAxisRange(
  results: Array<Pick<TransectPointResult, "lstCelsius">>,
): AxisRange {
  const medians = results
    .map((result) => result.lstCelsius.median)
    .filter((value): value is number => value !== null && Number.isFinite(value));

  if (medians.length === 0) return { min: 0, max: 40 };

  const low = Math.min(...medians);
  const high = Math.max(...medians);
  const span = Math.max(high - low, 4);
  const padding = Math.max(span * 0.25, 1.5);
  const step = niceStep(span + padding * 2);

  return {
    min: Math.floor((low - padding) / step) * step,
    max: Math.ceil((high + padding) / step) * step,
  };
}
