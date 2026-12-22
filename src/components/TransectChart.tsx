import { useEffect, useMemo, useRef } from "react";
import {
  Chart,
  type ChartConfiguration,
  type ChartDataset,
  type Plugin,
} from "chart.js/auto";
import { computeLstAxisRange, computeNdviAxisRange } from "../lib/chartScale";
import {
  getLandCoverClass,
  LAND_COVER_CLASSES,
  LAND_COVER_NO_DATA,
  type LandCoverClassInfo,
} from "../services/landcover/sentinelLandcover";
import type {
  LandCoverState,
  TransectPoint,
  TransectPointResult,
} from "../types";

const NDVI_LINE_COLOR = "#2e7d32";
const NDVI_BAND_COLOR = "rgba(46, 125, 50, 0.18)";
const LST_LINE_COLOR = "#c2410c";
const LST_BAND_COLOR = "rgba(234, 88, 12, 0.16)";
const GRID_COLOR = "rgba(0, 0, 0, 0.06)";
const TEXT_COLOR = "#4a4a4a";
const SMOOTH_TENSION = 0.4;

/** Extra bottom layout space reserved for the land-cover bar. */
const COVER_BAR_HEIGHT = 14;
const COVER_BAR_BOTTOM = 8;
const COVER_BAR_GAP = 10;
const COVER_BAR_SPACE = COVER_BAR_HEIGHT + COVER_BAR_BOTTOM + COVER_BAR_GAP;

type CoverChart = {
  chartArea: { left: number; right: number };
  scales: { x?: { getPixelForValue(value: number): number } };
};

export type TransectChartProps = {
  results: TransectPointResult[];
  landCover: LandCoverState;
  /** Draw smooth curves through the plotted points. Defaults to true. */
  smooth?: boolean;
  /** Called with the sample point under the hovered chart index, or null on leave. */
  onHoverPoint?: (point: TransectPoint | null) => void;
};

function coverBarTop(chartHeight: number): number {
  return chartHeight - COVER_BAR_BOTTOM - COVER_BAR_HEIGHT;
}

function getCoverBoundaries(chart: CoverChart, count: number): number[] {
  const xScale = chart.scales.x;
  if (!xScale || count <= 0) return [];
  const boundaries: number[] = [chart.chartArea.left];
  for (let i = 1; i < count; i++) {
    const previous = xScale.getPixelForValue(i - 1);
    const current = xScale.getPixelForValue(i);
    boundaries.push((previous + current) / 2);
  }
  boundaries.push(chart.chartArea.right);
  return boundaries;
}

function drawCoverBar(
  ctx: CanvasRenderingContext2D,
  chart: CoverChart & { height: number },
  boundaries: number[],
  samples: Array<{ code: number | null }>,
): void {
  const count = boundaries.length - 1;
  if (count <= 0) return;

  const classes: LandCoverClassInfo[] = Array.from({ length: count }, (_, i) =>
    getLandCoverClass(samples[i]?.code),
  );
  const top = coverBarTop(chart.height);

  let runStart = 0;
  for (let i = 1; i <= count; i++) {
    if (i === count || classes[i] !== classes[runStart]) {
      const x0 = boundaries[runStart];
      const x1 = boundaries[i];
      ctx.fillStyle = classes[runStart].color;
      ctx.fillRect(x0, top, x1 - x0, COVER_BAR_HEIGHT);
      runStart = i;
    }
  }

  ctx.save();
  ctx.strokeStyle = "rgba(0, 0, 0, 0.22)";
  ctx.lineWidth = 1;
  ctx.strokeRect(
    chart.chartArea.left + 0.5,
    top + 0.5,
    chart.chartArea.right - chart.chartArea.left - 1,
    COVER_BAR_HEIGHT - 1,
  );
  ctx.restore();
}

/**
 * Overlaid dual-axis chart: NDVI on the left (green) and LST °C on the right
 * (orange). Each index plots a mean line and a shaded mean ± 1 SD band.
 * When land-cover samples are available, a colored class bar is drawn below
 * the plot on the same distance scale.
 */
export function TransectChart({
  results,
  landCover,
  smooth = true,
  onHoverPoint,
}: TransectChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart<"line", (number | null)[], string> | null>(null);
  const onHoverPointRef = useRef(onHoverPoint);
  onHoverPointRef.current = onHoverPoint;
  const hoveredIndexRef = useRef<number | null>(null);

  const readyCover =
    landCover.status === "ready" && landCover.samples.length === results.length
      ? landCover
      : null;

  const presentClasses = useMemo<LandCoverClassInfo[]>(() => {
    if (!readyCover) return [];
    const present = new Set<number | null>();
    for (const sample of readyCover.samples) {
      present.add(getLandCoverClass(sample.code).code);
    }
    const entries = LAND_COVER_CLASSES.filter((entry) =>
      present.has(entry.code),
    );
    if (present.has(null)) entries.push(LAND_COVER_NO_DATA);
    return [...entries];
  }, [readyCover]);

  const notifyHover = (index: number | null) => {
    if (hoveredIndexRef.current === index) return;
    hoveredIndexRef.current = index;
    onHoverPointRef.current?.(index === null ? null : results[index] ?? null);
  };

  const config = useMemo<ChartConfiguration<"line", (number | null)[], string>>(() => {
    const labels = results.map((result) =>
      (result.distanceM / 1000).toFixed(2),
    );

    const ndviMean = results.map((result) => result.ndvi.mean);
    const ndviLow = results.map((result) =>
      result.ndvi.mean === null
        ? null
        : result.ndvi.mean - (result.ndvi.sd ?? 0),
    );
    const ndviHigh = results.map((result) =>
      result.ndvi.mean === null
        ? null
        : result.ndvi.mean + (result.ndvi.sd ?? 0),
    );
    const lstMean = results.map((result) => result.lstCelsius.mean);
    const lstLow = results.map((result) =>
      result.lstCelsius.mean === null
        ? null
        : result.lstCelsius.mean - (result.lstCelsius.sd ?? 0),
    );
    const lstHigh = results.map((result) =>
      result.lstCelsius.mean === null
        ? null
        : result.lstCelsius.mean + (result.lstCelsius.sd ?? 0),
    );
    const ndviAxis = computeNdviAxisRange(results);
    const lstAxis = computeLstAxisRange(results);
    const tension = smooth ? SMOOTH_TENSION : 0;

    const datasets: ChartDataset<"line", (number | null)[]>[] = [
      // NDVI band: index 0 = lower bound, index 1 = upper bound fills to index 0.
      {
        label: "",
        data: ndviLow,
        yAxisID: "yNdvi",
        borderWidth: 0,
        borderColor: "transparent",
        backgroundColor: "transparent",
        pointRadius: 0,
        pointHoverRadius: 0,
        tension,
        spanGaps: false,
        fill: false,
      },
      {
        label: "",
        data: ndviHigh,
        yAxisID: "yNdvi",
        borderWidth: 0,
        borderColor: "transparent",
        backgroundColor: NDVI_BAND_COLOR,
        pointRadius: 0,
        pointHoverRadius: 0,
        tension,
        spanGaps: false,
        fill: {
          target: 0,
          above: NDVI_BAND_COLOR,
          below: NDVI_BAND_COLOR,
        },
      },
      {
        label: "NDVI mean (band: mean ± 1 SD)",
        data: ndviMean,
        yAxisID: "yNdvi",
        borderColor: NDVI_LINE_COLOR,
        backgroundColor: NDVI_LINE_COLOR,
        borderWidth: 2,
        pointRadius: 0,
        pointHoverRadius: 3,
        pointHoverBackgroundColor: NDVI_LINE_COLOR,
        tension,
        spanGaps: false,
      },
      // LST band: index 3 = lower bound, index 4 = upper bound fills to index 3.
      {
        label: "",
        data: lstLow,
        yAxisID: "yLst",
        borderWidth: 0,
        borderColor: "transparent",
        backgroundColor: "transparent",
        pointRadius: 0,
        pointHoverRadius: 0,
        tension,
        spanGaps: false,
        fill: false,
      },
      {
        label: "",
        data: lstHigh,
        yAxisID: "yLst",
        borderWidth: 0,
        borderColor: "transparent",
        backgroundColor: LST_BAND_COLOR,
        pointRadius: 0,
        pointHoverRadius: 0,
        tension,
        spanGaps: false,
        fill: {
          target: 3,
          above: LST_BAND_COLOR,
          below: LST_BAND_COLOR,
        },
      },
      {
        label: "LST mean (band: mean ± 1 SD)",
        data: lstMean,
        yAxisID: "yLst",
        borderColor: LST_LINE_COLOR,
        backgroundColor: LST_LINE_COLOR,
        borderWidth: 2,
        pointRadius: 0,
        pointHoverRadius: 3,
        pointHoverBackgroundColor: LST_LINE_COLOR,
        tension,
        spanGaps: false,
      },
    ];

    const barPlugin: Plugin<"line"> = {
      id: "landCoverBar",
      afterDraw: (chart) => {
        if (!readyCover) return;
        const boundaries = getCoverBoundaries(chart, results.length);
        if (boundaries.length !== results.length + 1) return;
        drawCoverBar(chart.ctx, chart, boundaries, readyCover.samples);
      },
    };

    return {
      type: "line",
      data: { labels, datasets },
      plugins: [barPlugin],
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: "index", intersect: false },
        layout: {
          padding: { bottom: readyCover ? COVER_BAR_SPACE : 0 },
        },
        onHover: (_event, activeElements) => {
          const index =
            activeElements.length > 0 ? activeElements[0].index : null;
          notifyHover(index);
        },
        scales: {
          x: {
            title: {
              display: true,
              text: "Distance along transect (km)",
              color: TEXT_COLOR,
            },
            ticks: {
              color: TEXT_COLOR,
              maxTicksLimit: 10,
              autoSkip: true,
            },
            grid: { color: GRID_COLOR },
          },
          yNdvi: {
            type: "linear",
            position: "left",
            min: ndviAxis.min,
            max: ndviAxis.max,
            title: {
              display: true,
              text: "NDVI",
              color: NDVI_LINE_COLOR,
            },
            ticks: { color: NDVI_LINE_COLOR },
            grid: { color: GRID_COLOR, drawOnChartArea: true },
          },
          yLst: {
            type: "linear",
            position: "right",
            min: lstAxis.min,
            max: lstAxis.max,
            title: {
              display: true,
              text: "Land surface temperature (°C)",
              color: LST_LINE_COLOR,
            },
            ticks: { color: LST_LINE_COLOR },
            grid: { drawOnChartArea: false },
          },
        },
        plugins: {
          legend: {
            position: "top",
            labels: {
              usePointStyle: true,
              boxWidth: 12,
              color: TEXT_COLOR,
              filter: (item, chartData) => {
                const dataset =
                  item.datasetIndex === undefined
                    ? undefined
                    : chartData.datasets[item.datasetIndex];
                return Boolean(dataset?.label);
              },
            },
          },
          tooltip: {
            filter: (item) => Boolean(item.dataset.label),
            callbacks: {
              title: (items) =>
                items.length > 0 ? `Distance: ${items[0].label} km` : "",
              label: (context) => {
                const stat =
                  context.dataset.yAxisID === "yNdvi"
                    ? results[context.dataIndex]?.ndvi
                    : results[context.dataIndex]?.lstCelsius;
                if (!stat || stat.mean === null) {
                  return context.dataset.yAxisID === "yNdvi"
                    ? "NDVI mean: —"
                    : "LST mean: —";
                }
                const sd = stat.sd ?? 0;
                if (context.dataset.yAxisID === "yNdvi") {
                  return `NDVI mean: ${stat.mean.toFixed(3)} ± ${sd.toFixed(3)} SD`;
                }
                return `LST mean: ${stat.mean.toFixed(1)} ± ${sd.toFixed(1)} °C`;
              },
            },
          },
        },
      },
    };
  }, [results, readyCover, smooth]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const chart = new Chart(canvas, config);
    chartRef.current = chart;
    return () => {
      if (chartRef.current === chart) chartRef.current = null;
      chart.destroy();
      hoveredIndexRef.current = null;
      onHoverPointRef.current?.(null);
    };
  }, [config]);

  return (
    <div className="chart-block">
      <div className="chart-wrap">
        <canvas
          ref={canvasRef}
          aria-label="NDVI and land surface temperature mean and standard deviation chart with land cover"
        />
      </div>

      {readyCover && (
        <div className="landcover">
          <div
            className="landcover__legend"
            aria-label="Land cover classes along this transect"
          >
            {presentClasses.map((entry) => (
              <span
                className="landcover__key"
                key={entry.code ?? "no-data"}
              >
                <span
                  className="landcover__swatch"
                  style={{ backgroundColor: entry.color }}
                  aria-hidden="true"
                />
                {entry.name}
              </span>
            ))}
          </div>
        </div>
      )}

      {landCover.status === "none" && (
        <p className="landcover__note">
          No annual Sentinel-2 land cover layer covers this date range.
        </p>
      )}
      {landCover.status === "error" && (
        <p className="landcover__note landcover__note--error" role="status">
          {landCover.error}
        </p>
      )}
    </div>
  );
}
