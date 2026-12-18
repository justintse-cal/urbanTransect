import { useEffect, useMemo, useRef } from "react";
import {
  Chart,
  type ChartConfiguration,
  type ChartDataset,
} from "chart.js/auto";
import { computeLstAxisRange } from "../lib/chartScale";
import type { TransectPoint, TransectPointResult } from "../types";

const NDVI_LINE_COLOR = "#2e7d32";
const NDVI_BAND_COLOR = "rgba(46, 125, 50, 0.18)";
const LST_LINE_COLOR = "#c2410c";
const LST_BAND_COLOR = "rgba(234, 88, 12, 0.16)";
const GRID_COLOR = "rgba(0, 0, 0, 0.06)";
const TEXT_COLOR = "#4a4a4a";

export type TransectChartProps = {
  results: TransectPointResult[];
  /** Called with the sample point under the hovered chart index, or null on leave. */
  onHoverPoint?: (point: TransectPoint | null) => void;
};

/**
 * Overlaid dual-axis chart: NDVI on the left (green) and LST °C on the right
 * (orange), each plotted as a median line with a shaded min–max band against
 * distance along the transect in km. Scene counts are not shown.
 */
export function TransectChart({ results, onHoverPoint }: TransectChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onHoverPointRef = useRef(onHoverPoint);
  onHoverPointRef.current = onHoverPoint;
  const hoveredIndexRef = useRef<number | null>(null);

  const notifyHover = (index: number | null) => {
    if (hoveredIndexRef.current === index) return;
    hoveredIndexRef.current = index;
    onHoverPointRef.current?.(index === null ? null : results[index] ?? null);
  };

  const config = useMemo<ChartConfiguration<"line", (number | null)[], string>>(() => {
    const labels = results.map((result) =>
      (result.distanceM / 1000).toFixed(2),
    );

    const ndviMin = results.map((result) => result.ndvi.min);
    const ndviMax = results.map((result) => result.ndvi.max);
    const ndviMedian = results.map((result) => result.ndvi.median);
    const lstMin = results.map((result) => result.lstCelsius.min);
    const lstMax = results.map((result) => result.lstCelsius.max);
    const lstMedian = results.map((result) => result.lstCelsius.median);
    const lstAxis = computeLstAxisRange(results);

    const datasets: ChartDataset<"line", (number | null)[]>[] = [
      // NDVI band: index 0 = lower bound, index 1 = upper bound fills to index 0.
      {
        label: "",
        data: ndviMin,
        yAxisID: "yNdvi",
        borderWidth: 0,
        borderColor: "transparent",
        backgroundColor: "transparent",
        pointRadius: 0,
        pointHoverRadius: 0,
        tension: 0,
        spanGaps: false,
        fill: false,
      },
      {
        label: "",
        data: ndviMax,
        yAxisID: "yNdvi",
        borderWidth: 0,
        borderColor: "transparent",
        backgroundColor: NDVI_BAND_COLOR,
        pointRadius: 0,
        pointHoverRadius: 0,
        tension: 0,
        spanGaps: false,
        fill: {
          target: 0,
          above: NDVI_BAND_COLOR,
          below: NDVI_BAND_COLOR,
        },
      },
      {
        label: "NDVI median",
        data: ndviMedian,
        yAxisID: "yNdvi",
        borderColor: NDVI_LINE_COLOR,
        backgroundColor: NDVI_LINE_COLOR,
        borderWidth: 2,
        pointRadius: 0,
        pointHoverRadius: 3,
        pointHoverBackgroundColor: NDVI_LINE_COLOR,
        tension: 0,
        spanGaps: false,
      },
      // LST band: index 3 = lower bound, index 4 = upper bound fills to index 3.
      {
        label: "",
        data: lstMin,
        yAxisID: "yLst",
        borderWidth: 0,
        borderColor: "transparent",
        backgroundColor: "transparent",
        pointRadius: 0,
        pointHoverRadius: 0,
        tension: 0,
        spanGaps: false,
        fill: false,
      },
      {
        label: "",
        data: lstMax,
        yAxisID: "yLst",
        borderWidth: 0,
        borderColor: "transparent",
        backgroundColor: LST_BAND_COLOR,
        pointRadius: 0,
        pointHoverRadius: 0,
        tension: 0,
        spanGaps: false,
        fill: {
          target: 3,
          above: LST_BAND_COLOR,
          below: LST_BAND_COLOR,
        },
      },
      {
        label: "LST median (°C)",
        data: lstMedian,
        yAxisID: "yLst",
        borderColor: LST_LINE_COLOR,
        backgroundColor: LST_LINE_COLOR,
        borderWidth: 2,
        pointRadius: 0,
        pointHoverRadius: 3,
        pointHoverBackgroundColor: LST_LINE_COLOR,
        tension: 0,
        spanGaps: false,
      },
    ];

    return {
      type: "line",
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 200 },
        interaction: { mode: "index", intersect: false },
        onHover: (_event, activeElements) => {
          const index = activeElements.length > 0 ? activeElements[0].index : null;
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
            suggestedMin: -0.2,
            suggestedMax: 1,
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
                const value = context.parsed.y;
                if (value === null) return `${context.dataset.label}: —`;
                if (context.dataset.yAxisID === "yNdvi") {
                  return `${context.dataset.label}: ${value.toFixed(3)}`;
                }
                return `${context.dataset.label}: ${value.toFixed(1)} °C`;
              },
            },
          },
        },
      },
    };
  }, [results]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const chart = new Chart(canvas, config);
    return () => {
      chart.destroy();
      hoveredIndexRef.current = null;
      onHoverPointRef.current?.(null);
    };
  }, [config]);

  const handleMouseLeave = () => {
    hoveredIndexRef.current = null;
    onHoverPointRef.current?.(null);
  };

  return (
    <div className="chart-wrap">
      <canvas
        ref={canvasRef}
        aria-label="NDVI and land surface temperature profile chart"
        onMouseLeave={handleMouseLeave}
      />
    </div>
  );
}
