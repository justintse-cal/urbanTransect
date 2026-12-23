import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import "@arcgis/map-components/components/arcgis-layer-list";
import "@arcgis/map-components/components/arcgis-search";
import "@arcgis/map-components/components/arcgis-zoom";
import "@esri/calcite-components/components/calcite-button";
import "@esri/calcite-components/components/calcite-checkbox";
import "@esri/calcite-components/components/calcite-combobox";
import "@esri/calcite-components/components/calcite-combobox-item";
import "@esri/calcite-components/components/calcite-dialog";
import "@esri/calcite-components/components/calcite-input-date-picker";
import "@esri/calcite-components/components/calcite-loader";
import "@esri/calcite-components/components/calcite-notice";
import "@esri/calcite-components/components/calcite-panel";
import "@esri/calcite-components/components/calcite-slider";

import {
  ALL_MONTHS,
  DEFAULT_FILTERS,
  DEFAULT_SAMPLE_SPACING_METERS,
  FILTER_DEBOUNCE_MS,
  LANDSAT_SERVICE_URL,
  MAX_SAMPLE_SPACING_METERS,
  MIN_SAMPLE_SPACING_METERS,
  SAMPLE_SPACING_STEP_METERS,
} from "./config";
import { BAND_NUMBER } from "./services/landsat/bands";
import { MapView } from "./components/MapView";
import { TransectChart } from "./components/TransectChart";
import {
  BASEMAP_OPTIONS,
  DEFAULT_BASEMAP_ID,
  type BasemapId,
} from "./lib/basemaps";
import { sampleTransect } from "./lib/transect";
import {
  presetToLonLatPath,
  TRANSECT_PRESETS,
  type TransectPreset,
} from "./lib/transectPresets";
import {
  analyzeTransect,
  isAbortError,
} from "./services/landsat/analyzeTransect";
import { validateFilters } from "./services/landsat/queryScenes";
import {
  fetchLandCoverForTransect,
  SENTINEL_LANDCOVER_SERVICE_URL,
} from "./services/landcover/sentinelLandcover";
import type {
  AnalysisFilters,
  AnalysisProgress,
  AnalysisState,
  LandCoverState,
  LonLat,
  TransectPoint,
} from "./types";

function createIdleAnalysis(): AnalysisState {
  return {
    status: "idle",
    points: [],
    results: [],
    sceneCount: 0,
    failedScenes: [],
    lengthM: 0,
    progress: { phase: "querying", completed: 0, total: 0 },
    error: null,
  };
}

function readStringValue(event: Event): string {
  const target = event.target as { value?: unknown } | null;
  const value = target?.value;
  if (Array.isArray(value)) return String(value[0] ?? "");
  return value == null ? "" : String(value);
}

function readNumberValue(event: Event): number | null {
  const target = event.target as { value?: unknown } | null;
  const value = target?.value;
  const numeric = Array.isArray(value) ? Number(value[0]) : Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function describeError(error: unknown): string {
  let message = "";
  if (typeof error === "object" && error !== null) {
    const candidate = error as {
      message?: string;
      details?: { messages?: string[] };
    };
    message =
      candidate.message ||
      (Array.isArray(candidate.details?.messages)
        ? candidate.details.messages.join(" ")
        : "");
  }
  if (!message) {
    message = "Something went wrong while analyzing the transect.";
  }
  return message;
}

function describeLandCoverError(error: unknown): string {
  let message = "";
  if (typeof error === "object" && error !== null) {
    const candidate = error as {
      message?: string;
      details?: { messages?: string[] };
    };
    message =
      candidate.message ||
      (Array.isArray(candidate.details?.messages)
        ? candidate.details.messages.join(" ")
        : "");
  }
  return message
    ? `Land cover data could not be loaded: ${message}`
    : "Land cover data could not be loaded.";
}

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function sameMonths(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((month, index) => month === b[index]);
}

function progressText(progress: AnalysisProgress): string {
  if (progress.phase === "querying") return "Finding Landsat scenes…";
  if (progress.phase === "sampling") {
    return `Sampling scenes… ${progress.completed} / ${progress.total}`;
  }
  return "Done";
}

export function App() {
  const [filters, setFilters] = useState<AnalysisFilters>({
    ...DEFAULT_FILTERS,
  });
  const filtersError = useMemo(() => validateFilters(filters), [filters]);
  const [debouncedFilters, setDebouncedFilters] = useState<AnalysisFilters>({
    ...DEFAULT_FILTERS,
  });

  const [spacingMeters, setSpacingMeters] = useState(
    DEFAULT_SAMPLE_SPACING_METERS,
  );
  const [debouncedSpacing, setDebouncedSpacing] = useState(
    DEFAULT_SAMPLE_SPACING_METERS,
  );

  const [transect, setTransect] = useState<LonLat[] | null>(null);
  const [hoveredPoint, setHoveredPoint] = useState<TransectPoint | null>(null);
  const [layersOpen, setLayersOpen] = useState(false);
  const [basemapOpen, setBasemapOpen] = useState(false);
  const [activeBasemapId, setActiveBasemapId] =
    useState<BasemapId>(DEFAULT_BASEMAP_ID);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [chartCollapsed, setChartCollapsed] = useState(false);
  const [smoothLines, setSmoothLines] = useState(true);
  const [mapReady, setMapReady] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);
  const [drawRequestId, setDrawRequestId] = useState(0);
  const [runNonce, setRunNonce] = useState(0);
  const [selectedPresetName, setSelectedPresetName] = useState<string | null>(
    null,
  );
  const [presetRequest, setPresetRequest] = useState<{
    id: number;
    vertices: LonLat[];
  } | null>(null);
  const presetRequestIdRef = useRef(0);

  const [analysis, setAnalysis] = useState<AnalysisState>(() =>
    createIdleAnalysis(),
  );
  const [landCover, setLandCover] = useState<LandCoverState>({
    status: "idle",
  });
  const runIdRef = useRef(0);
  const landCoverRunIdRef = useRef(0);

  // Debounce date / cloud-cover / spacing changes before auto-rerunning.
  useEffect(() => {
    if (filtersError) return;
    const timer = window.setTimeout(() => {
      setDebouncedFilters((previous) =>
        previous.startDate === filters.startDate &&
        previous.endDate === filters.endDate &&
        previous.cloudPercent === filters.cloudPercent &&
        sameMonths(previous.months, filters.months)
          ? previous
          : { ...filters, months: [...filters.months] },
      );
      setDebouncedSpacing(spacingMeters);
    }, FILTER_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [filters, spacingMeters, filtersError]);

  const handleMapReady = useCallback(() => {
    setMapReady(true);
  }, []);

  const handleTransectComplete = useCallback(
    (vertices: LonLat[]) => {
      setSelectedPresetName(null);
      setTransect(vertices);
      // Run immediately after a new transect is drawn when the filters are valid.
      if (!validateFilters(filters)) {
        setDebouncedFilters({ ...filters });
      }
      setDebouncedSpacing(spacingMeters);
    },
    [filters, spacingMeters],
  );

  const handleDrawClick = useCallback(() => {
    setDrawRequestId((value) => value + 1);
  }, []);

  const handlePresetChange = useCallback((event: Event) => {
    const name = readStringValue(event);
    const preset: TransectPreset | undefined = TRANSECT_PRESETS.find(
      (entry) => entry.name === name,
    );
    if (!preset) {
      setSelectedPresetName(null);
      return;
    }

    const vertices = presetToLonLatPath(preset);
    const defaults = {
      ...DEFAULT_FILTERS,
      months: [...DEFAULT_FILTERS.months],
    };

    setSelectedPresetName(preset.name);
    setFilters(defaults);
    setDebouncedFilters({ ...defaults, months: [...defaults.months] });
    setSpacingMeters(DEFAULT_SAMPLE_SPACING_METERS);
    setDebouncedSpacing(DEFAULT_SAMPLE_SPACING_METERS);
    setTransect(vertices);
    setPresetRequest({
      id: ++presetRequestIdRef.current,
      vertices,
    });
  }, []);

  const handleSmoothChange = useCallback((event: Event) => {
    const target = event.target as { checked?: unknown } | null;
    setSmoothLines(Boolean(target?.checked));
  }, []);

  const handleStartDateChange = useCallback((event: Event) => {
    const value = readStringValue(event);
    setFilters((previous) => ({ ...previous, startDate: value }));
  }, []);

  const handleEndDateChange = useCallback((event: Event) => {
    const value = readStringValue(event);
    setFilters((previous) => ({ ...previous, endDate: value }));
  }, []);

  const handleCloudInput = useCallback((event: Event) => {
    const value = readNumberValue(event);
    if (value !== null) {
      setFilters((previous) => ({
        ...previous,
        cloudPercent: Math.max(0, Math.min(100, Math.round(value))),
      }));
    }
  }, []);

  const handleMonthsChange = useCallback((event: Event) => {
    const target = event.target as { value?: unknown } | null;
    const raw = target?.value;
    const values = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
    const selected = new Set(values.map((value) => Number(value)));
    setFilters((previous) => ({
      ...previous,
      months: ALL_MONTHS.filter((month) => selected.has(month)),
    }));
  }, []);

  const handleSpacingInput = useCallback((event: Event) => {
    const value = readNumberValue(event);
    if (value !== null) {
      setSpacingMeters(
        Math.max(
          MIN_SAMPLE_SPACING_METERS,
          Math.min(MAX_SAMPLE_SPACING_METERS, Math.round(value)),
        ),
      );
    }
  }, []);

  // Run the analysis whenever the transect or applied filters change.
  useEffect(() => {
    if (!transect || !debouncedFilters) {
      runIdRef.current++;
      setAnalysis((previous) =>
        previous.status === "idle" ? previous : createIdleAnalysis(),
      );
      return;
    }

    const validationError = validateFilters(debouncedFilters);
    if (validationError) return;

    const controller = new AbortController();
    const runId = ++runIdRef.current;

    setAnalysis({
      ...createIdleAnalysis(),
      status: "running",
      progress: { phase: "querying", completed: 0, total: 0 },
    });

    analyzeTransect({
      serviceUrl: LANDSAT_SERVICE_URL,
      vertices: transect,
      filters: debouncedFilters,
      spacingMeters: debouncedSpacing,
      signal: controller.signal,
      onProgress: (progress) => {
        if (runId !== runIdRef.current) return;
        setAnalysis((previous) =>
          previous.status === "running"
            ? { ...previous, progress }
            : previous,
        );
      },
      onTiming: (timing) => {
        if (runId !== runIdRef.current) return;
        if (import.meta.env.DEV) {
          console.info("[transect] analysis timing (ms)", timing);
        }
      },
    })
      .then((result) => {
        if (runId !== runIdRef.current) return;
        setAnalysis({
          status: "success",
          points: result.points,
          results: result.results,
          sceneCount: result.sceneCount,
          failedScenes: result.failedScenes,
          lengthM: result.lengthM,
          progress: {
            phase: "done",
            completed: result.sceneCount,
            total: result.sceneCount,
          },
          error: null,
        });
      })
      .catch((error: unknown) => {
        if (runId !== runIdRef.current || isAbortError(error)) return;
        setAnalysis({
          ...createIdleAnalysis(),
          status: "error",
          error: describeError(error),
        });
      });

    return () => {
      controller.abort();
    };
  }, [transect, debouncedFilters, debouncedSpacing, runNonce]);

  // Fetch the latest Sentinel-2 land-cover layer in the date range. This runs
  // beside the Landsat analysis and never blocks the chart.
  useEffect(() => {
    const requestId = ++landCoverRunIdRef.current;

    if (!transect || !debouncedFilters) {
      setLandCover({ status: "idle" });
      return;
    }
    if (validateFilters(debouncedFilters)) return;

    const { points } = sampleTransect(transect, {
      spacingMeters: debouncedSpacing,
    });
    if (points.length === 0) {
      setLandCover({ status: "none" });
      return;
    }

    const controller = new AbortController();
    setLandCover({ status: "loading" });

    fetchLandCoverForTransect({
      serviceUrl: SENTINEL_LANDCOVER_SERVICE_URL,
      startDate: debouncedFilters.startDate,
      endDate: debouncedFilters.endDate,
      points,
      signal: controller.signal,
    })
      .then((result) => {
        if (requestId !== landCoverRunIdRef.current) return;
        if (!result) {
          setLandCover({ status: "none" });
          return;
        }
        setLandCover({
          status: "ready",
          year: result.year,
          samples: result.samples,
        });
      })
      .catch((error: unknown) => {
        if (
          requestId !== landCoverRunIdRef.current ||
          isAbortError(error)
        ) {
          return;
        }
        setLandCover({
          status: "error",
          error: describeLandCoverError(error),
        });
      });

    return () => controller.abort();
  }, [transect, debouncedFilters, debouncedSpacing, runNonce]);

  const hasChart =
    analysis.status === "success" &&
    analysis.sceneCount > 0 &&
    analysis.results.length > 0;
  const hasAnyValue =
    hasChart &&
    analysis.results.some(
      (result) =>
        result.ndvi.mean !== null || result.lstCelsius.mean !== null,
    );

  const canDraw = mapReady && !isDrawing;
  const visualizationFilters =
    transect && debouncedFilters && !validateFilters(debouncedFilters)
      ? debouncedFilters
      : null;

  const usedSceneCount = analysis.sceneCount - analysis.failedScenes.length;
  const sceneUsageText =
    analysis.status === "success" && analysis.sceneCount > 0
      ? `${usedSceneCount}/${analysis.sceneCount} scenes used`
      : null;

  const drawButton = (
    <calcite-button
      scale="m"
      iconStart="pencil"
      disabled={!canDraw}
      onClick={handleDrawClick}
    >
      {isDrawing ? "Drawing…" : "Draw transect"}
    </calcite-button>
  );

  let chartContent: React.ReactNode;

  if (analysis.status === "running") {
    chartContent = (
      <div className="state state--loading">
        <calcite-loader inline label={progressText(analysis.progress)} />
      </div>
    );
  } else if (analysis.status === "error") {
    chartContent = (
      <div className="state">
        <calcite-notice kind="danger" open scale="s">
          <div slot="title">Analysis failed</div>
          <div slot="message">{analysis.error}</div>
        </calcite-notice>
        <calcite-button
          scale="s"
          appearance="outline"
          onClick={() => setRunNonce((value) => value + 1)}
        >
          Try again
        </calcite-button>
      </div>
    );
  } else if (
    analysis.status === "success" &&
    analysis.sceneCount === 0
  ) {
    chartContent = (
      <div className="state state--empty">
        <p>
          No Landsat 8/9 Tier 1 scenes match these filters for this transect.
        </p>
        <p className="state__hint">
          Try a wider date range or a higher cloud-cover threshold.
        </p>
      </div>
    );
  } else if (hasChart) {
    chartContent = hasAnyValue ? (
      <TransectChart
        results={analysis.results}
        landCover={landCover}
        smooth={smoothLines}
        onHoverPoint={setHoveredPoint}
      />
    ) : (
      <calcite-notice kind="warning" open scale="s">
        <div slot="title">No valid observations</div>
        <div slot="message">
          Scenes matched the filters, but no clear, valid pixels were
          found along this transect. Try a wider date range or
          cloud-cover threshold.
        </div>
      </calcite-notice>
    );
  } else {
    chartContent = (
      <div className="state state--empty">
        <p>
          Draw a line on the map to see NDVI and LST transects.
        </p>
      </div>
    );
  }

  return (
    <div className="app">
      <MapView
        serviceUrl={LANDSAT_SERVICE_URL}
        basemapId={activeBasemapId}
        drawRequestId={drawRequestId}
        presetRequest={presetRequest}
        hoveredPoint={hoveredPoint}
        visualizationFilters={visualizationFilters}
        onReady={handleMapReady}
        onTransectComplete={handleTransectComplete}
        onDrawingChange={setIsDrawing}
      />

      <div className="top-bar">
        <header className="title-panel">
          <div className="title-panel__brand">
            <h1 className="title-panel__title">Urban Transect</h1>
            <calcite-button
              scale="s"
              appearance="transparent"
              kind="neutral"
              iconStart="information"
              aria-label="About Urban Transect"
              title="About"
              onClick={() => setAboutOpen(true)}
            />
          </div>
        </header>

        <div className="top-bar__right">
          <div className="map-search">
            <arcgis-search
              referenceElement="map"
              label="Search address or place"
            />
          </div>

          <div className="map-tools-row">
            {layersOpen && (
              <aside className="layers-panel" aria-label="Layers">
                <calcite-panel
                  heading="Layers"
                  closable
                  oncalcitePanelClose={() => setLayersOpen(false)}
                >
                  <arcgis-layer-list
                    referenceElement="map"
                    visibilityAppearance="checkbox"
                  />
                </calcite-panel>
              </aside>
            )}

            {basemapOpen && (
              <aside className="basemap-panel" aria-label="Basemaps">
                <calcite-panel
                  heading="Basemaps"
                  closable
                  oncalcitePanelClose={() => setBasemapOpen(false)}
                >
                  <div className="basemap-list">
                    {BASEMAP_OPTIONS.map((option) => {
                      const selected = option.id === activeBasemapId;
                      return (
                        <calcite-button
                          key={option.id}
                          width="full"
                          scale="s"
                          appearance={selected ? "solid" : "outline"}
                          kind={selected ? "brand" : "neutral"}
                          iconStart={selected ? "check" : undefined}
                          aria-pressed={selected}
                          onClick={() => setActiveBasemapId(option.id)}
                        >
                          {option.title}
                        </calcite-button>
                      );
                    })}
                  </div>
                </calcite-panel>
              </aside>
            )}

            <div className="map-tools" role="toolbar" aria-label="Map tools">
              <arcgis-zoom referenceElement="map" layout="vertical" />
              <calcite-button
                scale="m"
                appearance="solid"
                kind="neutral"
                iconStart="layers"
                aria-label="Layer list"
                aria-expanded={layersOpen}
                title="Layers"
                onClick={() => {
                  setLayersOpen((open) => !open);
                  setBasemapOpen(false);
                }}
              />
              <calcite-button
                scale="m"
                appearance="solid"
                kind="neutral"
                iconStart="basemap"
                aria-label="Basemaps"
                aria-expanded={basemapOpen}
                title="Basemaps"
                onClick={() => {
                  setBasemapOpen((open) => !open);
                  setLayersOpen(false);
                }}
              />
            </div>
          </div>
        </div>
      </div>

      <section className="bottom-panel" aria-label="Transect analysis">
        <div className="bottom-panel__layout">
        <header className="bottom-panel__header">
            <div className="controls">
            <div className="control-field control-field--preset">
              <span className="control-field__label">Preset transect</span>
              <calcite-combobox
                className="month-select"
                scale="s"
                label="Preset transect"
                placeholder="Select a preset"
                selectionMode="single"
                value={selectedPresetName ?? ""}
                oncalciteComboboxChange={handlePresetChange}
              >
                {TRANSECT_PRESETS.map((preset) => (
                  <calcite-combobox-item
                    key={preset.name}
                    value={preset.name}
                    heading={preset.name}
                    selected={selectedPresetName === preset.name}
                  />
                ))}
              </calcite-combobox>
            </div>
            <div className="control-field">
              <span className="control-field__label">Start date</span>
              <calcite-input-date-picker
                scale="s"
                value={filters.startDate}
                oncalciteInputDatePickerChange={handleStartDateChange}
              />
            </div>
            <div className="control-field">
              <span className="control-field__label">End date</span>
              <calcite-input-date-picker
                scale="s"
                value={filters.endDate}
                oncalciteInputDatePickerChange={handleEndDateChange}
              />
            </div>
            <div className="control-field control-field--months">
              <span className="control-field__label">Months</span>
              <calcite-combobox
                className="month-select"
                scale="s"
                label="Months"
                placeholder="Select months"
                selectionMode="multiple"
                selectAllEnabled
                messageOverrides={{ selectAll: "All" }}
                maxItems={2}
                value={filters.months.map(String)}
                oncalciteComboboxChange={handleMonthsChange}
              >
                {ALL_MONTHS.map((month) => (
                  <calcite-combobox-item
                    key={month}
                    value={String(month)}
                    heading={MONTH_NAMES[month - 1]}
                    selected={filters.months.includes(month)}
                  />
                ))}
              </calcite-combobox>
            </div>
            <div className="control-field control-field--slider">
              <span className="control-field__label">
                Cloud cover ≤ {filters.cloudPercent}%
              </span>
              <calcite-slider
                min={0}
                max={100}
                step={1}
                value={filters.cloudPercent}
                label="Cloud cover threshold (%)"
                oncalciteSliderInput={handleCloudInput}
              />
            </div>
            <div className="control-field control-field--slider">
              <span className="control-field__label">
                Point spacing: {spacingMeters} m
              </span>
              <calcite-slider
                min={MIN_SAMPLE_SPACING_METERS}
                max={MAX_SAMPLE_SPACING_METERS}
                step={SAMPLE_SPACING_STEP_METERS}
                value={spacingMeters}
                label="Distance between sampling points (metres)"
                oncalciteSliderInput={handleSpacingInput}
              />
            </div>
            </div>
            <div className="bottom-panel__options">
              <div
                className="chart-option"
                title="Draw smooth curves on the chart lines"
              >
                <calcite-checkbox
                  scale="s"
                  checked={smoothLines}
                  labelText="Smooth lines"
                  oncalciteCheckboxChange={handleSmoothChange}
                />
              </div>
              <calcite-button
                className="bottom-panel__toggle"
                scale="s"
                appearance="transparent"
                kind="neutral"
                iconStart={chartCollapsed ? "chevronUp" : "chevronDown"}
                aria-expanded={!chartCollapsed}
                aria-controls="chart-panel-body"
                aria-label={
                  chartCollapsed ? "Expand chart panel" : "Collapse chart panel"
                }
                title={
                  chartCollapsed ? "Expand chart panel" : "Collapse chart panel"
                }
                onClick={() => setChartCollapsed((collapsed) => !collapsed)}
              />
            </div>

          {filtersError && (
            <div className="message message--error" role="alert">
              {filtersError}
            </div>
          )}
          {isDrawing && (
            <div className="draw-hint">
              Click the map to add vertices. Double-click or press Enter to
              finish; press Esc to cancel.
            </div>
          )}
        </header>

        {!chartCollapsed && (
          <div className="bottom-panel__body" id="chart-panel-body">
            {!transect ? (
              <div className="chart-prompt">
                <div className="state state--empty">
                  <p>
                    Draw a line on the map to see NDVI and LST transects.
                  </p>
                  <p className="state__hint">
                    Click the map to add vertices; double-click or press Enter
                    to finish.
                  </p>
                </div>
                {drawButton}
              </div>
            ) : (
              <>
                <div className="chart-toolbar">
                  {drawButton}
                  {sceneUsageText && (
                    <span className="chart-toolbar__usage">
                      {sceneUsageText}
                    </span>
                  )}
                </div>
                {chartContent}
              </>
            )}
          </div>
        )}
        </div>
      </section>

      <calcite-dialog
        heading="About Urban Transect"
        icon="information"
        open={aboutOpen}
        modal
        widthScale="m"
        oncalciteDialogClose={() => setAboutOpen(false)}
      >
        <div className="about">
          <p>
            Urban Transect is a ArcGIS Maps SDK for JavaScript app
            for exploring NDVI and land surface temperature (LST) measured by Landsat along a
            transect anywhere in the world.
          </p>

          <section>
            <h2>Data</h2>
            <p>
              Landsat Collection 2 Level-2 imagery from the Esri Living Atlas
              Landsat Level-2 image service: Landsat 8 and 9, Tier 1, acquired
              within the selected date range and months with scene cloud cover
              at or below the selected threshold.
            </p>
          </section>

          <section>
            <h2>Method</h2>
            <p>
              NDVI = (Band {BAND_NUMBER.nir} NIR − Band {BAND_NUMBER.red} Red)
              / (Band {BAND_NUMBER.nir} NIR + Band {BAND_NUMBER.red} Red)
            </p>
            <p>
              LST (°C) = Band {BAND_NUMBER.surfaceTemp} Surface Temperature
              (Kelvin) − 273.15.
            </p>
            <p>
              Valid pixels require Band {BAND_NUMBER.pixelQa} Pixel QA bits 0–4
              clear (fill, dilated cloud, cirrus, cloud, cloud shadow; snow and
              water are kept). LST also requires Band {BAND_NUMBER.surfaceTempQa}{" "}
              Surface Temperature QA &gt; 0 (uncertainty in Kelvin, 0.01
              scale).
            </p>
          </section>

          <section>
            <h2>Sampling and composite</h2>
            <p>
              Sample points are spaced along the transect at the selected
              interval, by default 30 m (the spatial resolution of Landsat
              8/9). Each selected scene is sampled at every point, and valid
              observations are reduced per point to a mean and a sample
              standard deviation for NDVI and LST. The chart draws the mean
              line and a shaded mean ± 1 SD band.
            </p>
          </section>

          <section>
            <h2>Land cover</h2>
            <p>
              Sentinel-2 10 m Land Cover from Esri Living Atlas of the World.
              The bar below the chart uses the latest annual layer whose year
              is inside the selected date range. It is sampled at the same
              transect points as the chart.
            </p>
          </section>

          <section>
            <h2>Attribution</h2>
            <p>
              Landsat imagery courtesy of USGS and NASA, accessed through Esri
              Living Atlas of the World. Sentinel-2 10 m Land Cover produced
              by Impact Observatory, Microsoft, and Esri. Basemap and services
              © Esri.
            </p>
          </section>
        </div>
        <calcite-button
          slot="footer-end"
          scale="s"
          onClick={() => setAboutOpen(false)}
        >
          Close
        </calcite-button>
      </calcite-dialog>
    </div>
  );
}
