import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import "@arcgis/map-components/components/arcgis-layer-list";
import "@arcgis/map-components/components/arcgis-search";
import "@arcgis/map-components/components/arcgis-zoom";
import "@esri/calcite-components/components/calcite-button";
import "@esri/calcite-components/components/calcite-chip";
import "@esri/calcite-components/components/calcite-dialog";
import "@esri/calcite-components/components/calcite-input-date-picker";
import "@esri/calcite-components/components/calcite-loader";
import "@esri/calcite-components/components/calcite-notice";
import "@esri/calcite-components/components/calcite-panel";
import "@esri/calcite-components/components/calcite-slider";

import {
  ARCGIS_CLIENT_ID,
  ARCGIS_PORTAL_URL,
  DEFAULT_FILTERS,
  DEFAULT_SAMPLE_SPACING_METERS,
  FILTER_DEBOUNCE_MS,
  LANDSAT_SERVICE_URL,
  MAX_SAMPLE_SPACING_METERS,
  MIN_SAMPLE_SPACING_METERS,
  SAMPLE_SPACING_STEP_METERS,
  USES_SERVICE_PROXY,
} from "./config";
import { BAND_NUMBER } from "./services/landsat/bands";
import {
  configureOAuth,
  esriId,
  signIn,
  signOut,
} from "./auth/configureOAuth";
import { MapView } from "./components/MapView";
import { TransectChart } from "./components/TransectChart";
import {
  BASEMAP_OPTIONS,
  DEFAULT_BASEMAP_ID,
  type BasemapId,
} from "./lib/basemaps";
import { sampleTransect } from "./lib/transect";
import {
  analyzeTransect,
  clearAnalysisCache,
  isAbortError,
} from "./services/landsat/analyzeTransect";
import { validateFilters } from "./services/landsat/queryScenes";
import {
  clearLandCoverCache,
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

const REQUIRES_SIGN_IN = !USES_SERVICE_PROXY;

function describeError(error: unknown, signInHint = true): string {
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
  if (
    signInHint &&
    (/\b49[89]\b/.test(message) ||
      /token/i.test(message) ||
      /not authorized/i.test(message) ||
      /authentication/i.test(message))
  ) {
    message +=
      " Sign in with an ArcGIS account entitled to the Landsat Level-2 service and try again.";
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

function progressText(progress: AnalysisProgress): string {
  if (progress.phase === "querying") return "Finding Landsat scenes…";
  if (progress.phase === "sampling") {
    return `Sampling scenes… ${progress.completed} / ${progress.total}`;
  }
  return "Done";
}

export function App() {
  const [userId, setUserId] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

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
  const [mapReady, setMapReady] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);
  const [drawRequestId, setDrawRequestId] = useState(0);
  const [runNonce, setRunNonce] = useState(0);

  const [analysis, setAnalysis] = useState<AnalysisState>(() =>
    createIdleAnalysis(),
  );
  const [landCover, setLandCover] = useState<LandCoverState>({
    status: "idle",
  });
  const runIdRef = useRef(0);
  const landCoverRunIdRef = useRef(0);

  const signedIn = Boolean(userId);
  // With a configured proxy URL, Landsat data is public and no sign-in is needed.
  const hasAccess = !REQUIRES_SIGN_IN || signedIn;

  // Configure OAuth and restore an existing SDK credential (direct-URL mode only).
  useEffect(() => {
    if (!REQUIRES_SIGN_IN) return;
    configureOAuth({ appId: ARCGIS_CLIENT_ID, portalUrl: ARCGIS_PORTAL_URL });
    const existing = esriId.findCredential(LANDSAT_SERVICE_URL);
    if (existing?.userId) setUserId(existing.userId);

    const handle = esriId.on("credential-create", (event) => {
      if (event.credential?.userId) setUserId(event.credential.userId);
    });
    return () => handle.remove();
  }, []);

  // Debounce date / cloud-cover / spacing changes before auto-rerunning.
  useEffect(() => {
    if (filtersError) return;
    const timer = window.setTimeout(() => {
      setDebouncedFilters((previous) =>
        previous.startDate === filters.startDate &&
        previous.endDate === filters.endDate &&
        previous.cloudPercent === filters.cloudPercent
          ? previous
          : { ...filters },
      );
      setDebouncedSpacing(spacingMeters);
    }, FILTER_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [filters, spacingMeters, filtersError]);

  const handleSignIn = useCallback(async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      const credential = await signIn(LANDSAT_SERVICE_URL);
      if (credential?.userId) setUserId(credential.userId);
    } catch (error) {
      if (!isAbortError(error)) {
        const message = describeError(error);
        if (!/closed|cancel|popup/i.test(message)) setAuthError(message);
      }
    } finally {
      setSigningIn(false);
    }
  }, []);

  const handleSignOut = useCallback(() => {
    signOut();
    clearAnalysisCache();
    clearLandCoverCache();
    landCoverRunIdRef.current++;
    setUserId(null);
    setAuthError(null);
    setAnalysis(createIdleAnalysis());
    setLandCover({ status: "idle" });
  }, []);

  const handleMapReady = useCallback(() => {
    setMapReady(true);
  }, []);

  const handleTransectComplete = useCallback(
    (vertices: LonLat[]) => {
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
    if (!hasAccess || !transect || !debouncedFilters) {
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
      onPartial: (partial) => {
        if (runId !== runIdRef.current) return;
        setAnalysis((previous) =>
          previous.status === "running"
            ? {
                ...previous,
                points: partial.points,
                results: partial.results,
                sceneCount: partial.sceneCount,
                failedScenes: partial.failedScenes,
                lengthM: partial.lengthM,
              }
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
          error: describeError(error, REQUIRES_SIGN_IN),
        });
      });

    return () => {
      controller.abort();
    };
  }, [hasAccess, userId, transect, debouncedFilters, debouncedSpacing, runNonce]);

  // Fetch the latest Sentinel-2 land-cover layer in the date range. This runs
  // beside the Landsat analysis and never blocks the chart.
  useEffect(() => {
    const requestId = ++landCoverRunIdRef.current;

    if (!hasAccess || !transect || !debouncedFilters) {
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
  }, [hasAccess, transect, debouncedFilters, debouncedSpacing, runNonce]);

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

  const canDraw = hasAccess && mapReady && !isDrawing;

  let chartContent: React.ReactNode;

  if (!hasAccess) {
    chartContent = (
      <div className="state">
        {authError && (
          <calcite-notice kind="danger" open scale="s">
            <div slot="title">Sign-in error</div>
            <div slot="message">{authError}</div>
          </calcite-notice>
        )}
        <calcite-notice kind="info" open scale="s">
          <div slot="title">Sign in required</div>
          <div slot="message">
            The Landsat Level-2 image service is Living Atlas subscriber
            content. Sign in with your ArcGIS Location Platform account to
            analyze a transect.
          </div>
        </calcite-notice>
        <calcite-button
          onClick={handleSignIn}
          loading={signingIn}
          disabled={signingIn}
        >
          Sign in
        </calcite-button>
      </div>
    );
  } else if (!transect) {
    chartContent = (
      <div className="state state--empty">
        <p>
          Draw a transect on the map to see NDVI and LST mean ± 1 SD along the
          line.
        </p>
        <p className="state__hint">
          Click the map to add vertices; double-click or press Enter to finish.
        </p>
      </div>
    );
  } else if (analysis.status === "running") {
    const hasPartialValues = analysis.results.some(
      (result) =>
        result.ndvi.mean !== null || result.lstCelsius.mean !== null,
    );
    chartContent = hasPartialValues ? (
      <>
        <div className="chart-progress" role="status">
          <calcite-loader
            inline
            label={progressText(analysis.progress)}
            text={progressText(analysis.progress)}
          />
        </div>
        <TransectChart
          results={analysis.results}
          landCover={landCover}
          onHoverPoint={setHoveredPoint}
        />
      </>
    ) : (
      <div className="state state--loading">
        <calcite-loader
          inline
          label={progressText(analysis.progress)}
          text={progressText(analysis.progress)}
        />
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
    chartContent = (
      <>
        {analysis.failedScenes.length > 0 && (
          <calcite-notice kind="warning" open scale="s">
            <div slot="message">
              {analysis.failedScenes.length} of {analysis.sceneCount} scenes
              could not be sampled. The chart uses the remaining scenes.
            </div>
          </calcite-notice>
        )}
        {hasAnyValue ? (
          <TransectChart
            results={analysis.results}
            landCover={landCover}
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
        )}
      </>
    );
  } else {
    chartContent = (
      <div className="state state--empty">
        <p>
          Draw a transect on the map to see NDVI and LST mean ± 1 SD along the
          line.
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
        hoveredPoint={hoveredPoint}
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
          {REQUIRES_SIGN_IN && (
            <div className="title-panel__actions">
              {signedIn ? (
                <>
                  <calcite-chip
                    scale="s"
                    kind="brand"
                    icon="user"
                    label={userId ?? ""}
                  />
                  <calcite-button
                    scale="s"
                    appearance="transparent"
                    kind="neutral"
                    onClick={handleSignOut}
                  >
                    Sign out
                  </calcite-button>
                </>
              ) : (
                <calcite-button
                  scale="s"
                  iconStart="user"
                  loading={signingIn}
                  disabled={signingIn}
                  onClick={handleSignIn}
                >
                  Sign in
                </calcite-button>
              )}
            </div>
          )}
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
        <header className="bottom-panel__header">
          <div className="bottom-panel__header-row">
            <div className="controls">
            <div className="control-field">
              <span className="control-field__label">Start date</span>
              <calcite-input-date-picker
                scale="s"
                value={filters.startDate}
                disabled={!hasAccess}
                oncalciteInputDatePickerChange={handleStartDateChange}
              />
            </div>
            <div className="control-field">
              <span className="control-field__label">End date</span>
              <calcite-input-date-picker
                scale="s"
                value={filters.endDate}
                disabled={!hasAccess}
                oncalciteInputDatePickerChange={handleEndDateChange}
              />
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
                disabled={!hasAccess}
                labelText="Cloud cover threshold (%)"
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
                disabled={!hasAccess}
                labelText="Distance between sampling points (metres)"
                oncalciteSliderInput={handleSpacingInput}
              />
            </div>
            <calcite-button
              scale="s"
              iconStart="pencil"
              disabled={!canDraw}
              onClick={handleDrawClick}
            >
              {isDrawing ? "Drawing…" : "Draw transect"}
              </calcite-button>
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
          {authError && hasAccess && (
            <div className="message message--error" role="alert">
              {authError}
            </div>
          )}
        </header>

        {!chartCollapsed && (
          <div className="bottom-panel__body" id="chart-panel-body">
            {chartContent}
          </div>
        )}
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
            Urban Transect is a map-centric ArcGIS Maps SDK for JavaScript app
            for exploring NDVI and land surface temperature (LST) along a
            transect in Hong Kong. Draw a line on the map to sample a per-pixel
            temporal mean and standard deviation at points along it.
          </p>

          <section>
            <h2>Data</h2>
            <p>
              Landsat Collection 2 Level-2 imagery from the Esri Living Atlas
              Landsat Level-2 image service: Landsat 8 and 9, Tier 1, acquired
              within the selected date range with scene cloud cover at or below
              the selected threshold.
            </p>
          </section>

          <section>
            <h2>Method</h2>
            <p>
              NDVI = (Band {BAND_NUMBER.nir} NIR − Band {BAND_NUMBER.red} Red)
              / (Band {BAND_NUMBER.nir} NIR + Band {BAND_NUMBER.red} Red),
              computed from surface reflectance.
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
              scale). Band assignments are fixed and not user configurable.
            </p>
            <ul>
              <li>Band {BAND_NUMBER.red} — Red</li>
              <li>Band {BAND_NUMBER.nir} — NIR</li>
              <li>Band {BAND_NUMBER.pixelQa} — Pixel QA</li>
              <li>
                Band {BAND_NUMBER.surfaceTemp} — Surface Temperature (Kelvin)
              </li>
              <li>Band {BAND_NUMBER.surfaceTempQa} — Surface Temperature QA</li>
            </ul>
          </section>

          <section>
            <h2>Sampling and composite</h2>
            <p>
              Sample points are spaced along the transect at the selected
              interval, by default 30 m (the spatial resolution of Landsat
              8/9). Each selected scene is sampled at every point, and valid
              observations are reduced per point to a mean and a sample
              standard deviation for NDVI and LST. The chart draws the mean
              line and a shaded mean ± 1 SD band. Each y-axis fits the plotted
              band and line.
            </p>
          </section>

          <section>
            <h2>Land cover</h2>
            <p>
              Sentinel-2 10 m Land Cover from Esri Living Atlas of the World.
              The bar below the chart uses the latest annual layer whose year
              is inside the selected date range. It is sampled at the same
              transect points as the chart. The legend lists only classes
              present along the transect.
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
