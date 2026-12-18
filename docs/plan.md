# Implementation Plan — Urban Transect: NDVI & Land Surface Temperature

- **Status:** Plan (docs only; no application code yet)
- **Date:** 2026-12-17
- **Location:** Hong Kong (default map view; verification transect in Kowloon)
- **Related docs:** [Glossary](./glossary.md) · ADRs: [0001 Auth & access](./adr/0001-authentication-and-data-access.md) · [0002 Temporal composite](./adr/0002-per-pixel-temporal-composite.md) · [0003 Scene selection & pixel validity](./adr/0003-scene-selection-and-pixel-validity.md) · [0004 Transect sampling & request flow](./adr/0004-transect-sampling-and-request-flow.md) · [0005 Stack, UI & chart](./adr/0005-stack-ui-and-chart.md)

## 1. Goal and scope

A map-centric web app that lets a user draw a transect line, choose a date range and cloud-cover threshold, and see along that transect the **min, median and max** of **NDVI** and **Land Surface Temperature (LST, °C)** computed as a **per-pixel temporal composite** (GEE-style reducer across Landsat scenes) from the Living Atlas Landsat Collection 2 Level-2 image service.

The chart overlays NDVI and LST on the same chart (dual y-axes): shaded min–max bands plus median lines, plotted against distance along the transect.

### In scope (v1)

- OAuth sign-in with the user's existing ArcGIS Location Platform OAuth credentials item.
- Card-style map (light gray canvas basemap) centered on Hong Kong; title overlay at top.
- Layer list containing the Landsat imagery layer (visibility **off** by default) and the transect layer.
- Draw a multi-vertex transect polyline: click vertices, double-click or Enter to finish, Esc cancels; a new draw replaces the old transect.
- Controls in the bottom panel header: start date, end date, cloud-cover %, Draw transect button, sign-in state; defaults `2021-01-01` – `2026-01-01`, cloud `20%`; debounced auto-rerun.
- Semi-transparent bottom panel over the map holding the chart and states.
- Analysis per ADRs 0002–0004: Landsat 8+9, Tier 1, scene cloud filter + per-pixel QA mask (reject fill/dilated cloud/cirrus/cloud/cloud shadow; keep snow/water), composite min/median/max per sample point, no scene counts in UI, no statistical outlier removal.
- Calcite Design System UI, React 19 + Vite + TypeScript, `@arcgis/map-components` + `@arcgis/core`, Chart.js.

### Out of scope (v1)

- Anonymous public access / server-side token proxy / utility proxy (documented fallback only).
- True materialized composite raster layers or map display of composite statistics (only imagery layer + transect on layer list).
- Multi-transect comparison, saved transects, export/CSV, temporal charts, change detection, Landsat 4/5/7.
- Scene counts or coverage indicators in the tooltip/UI.
- Statistical outlier rejection beyond QA/NoData masking.

## 2. Confirmed decisions (from grilling Round 1 + follow-up)

| # | Topic | Decision |
| --- | --- | --- |
| 1 | Statistics | Composite-image approach: per-pixel temporal reducer (min, median, max) across selected scenes, equivalent to GEE reducer; evaluated at transect sample pixels. |
| 2 | Validity/QA | Scene cloud-cover filter **plus** per-pixel QA mask; exclude fill, dilated cloud, cirrus, cloud, cloud shadow; keep snow and water. |
| 3 | Mission | Landsat 8 + 9 only, Tier 1 (`name` ends `_T1`; `category = 1` only selects primary rasters). |
| 4 | Partial coverage | Multiple scenes used per point; scene counts **not displayed**. |
| 5 | Outliers | Drop fill/NoData (and QA-invalid) only; no statistical outlier trimming. |
| 6 | Sampling | Point spacing control 30–300 m, default **30 m** (Landsat resolution), point count clamped to 30–400. |
| 7 | Auth | ArcGIS Location Platform OAuth application item → user authentication (PKCE popup); see §4 for user checklist. |
| 8 | Hosting | Static SPA deployment; production redirect URL added to OAuth item. |
| 9 | Imagery layer | Add Landsat imagery to layer list; visibility **off** by default. |
| 10 | Chart | Overlay NDVI and LST on the same chart (dual axes) to show their relationship. |
| 11 | Controls | In bottom panel header; defaults 2021-01-01 → 2026-01-01, cloud 20%, point spacing 30 m; auto-rerun debounced. |
| 12 | Drawing | Multi-vertex polyline; click, double-click/Enter finish; new draw replaces old. |
| 13 | Stack/UI | Vite + React + TS, `@arcgis/map-components` + `@arcgis/core`, Chart.js, **Calcite** for UI. |
| 14 | Docs | `docs/plan.md`, `docs/glossary.md`, `docs/adr/NNNN-*.md`. |
| 15 | Location | Hong Kong. |

## 3. Architecture overview

```
┌──────────────────────────────────────────────────────────────────────┐
│ calcite-shell (content-behind)                                       │
│  top overlay: calcite-navigation (title "Urban Transect" + sign-in)  │
│  ┌───────────────────────────────┐   ┌────────────────────────────┐  │
│  │ arcgis-map (basemap gray,     │   │ Layers panel                │  │
│  │ Hong Kong, zoom ~11)          │   │  arcgis-layer-list          │  │
│  │  - Transect GraphicsLayer     │   │   - Landsat C2 L2 (off)     │  │
│  │  - Landsat ImageryLayer(off)  │   │   - Transect (on)           │  │
│  │  SketchViewModel              │   └────────────────────────────┘  │
│  └───────────────────────────────┘                                   │
│  ┌── bottom overlay (semi-transparent Calcite panel, over map) ───┐  │
│  │ header: [start date] [end date] [cloud %] [Draw transect]      │  │
│  │ chart: dual-axis Chart.js — NDVI (left, green) & LST (right,   │  │
│  │        orange): shaded min–max bands + median lines vs km      │  │
│  └────────────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────────────┘

Data flow (browser only, no backend):
UI state ──▶ queryScenes() ──▶ GET {service}/query  (OAuth via SDK request)
         ──▶ sampleTransect() (geodesic points, N=30..400, ~60 m)
         ──▶ for each scene: getSamples(multipoint, LockRaster[objectId])
         ──▶ parse bands → QA mask → NDVI / LST per scene-point
         ──▶ reduce per point (min / median / max)
         ──▶ TransectPointResult[] ──▶ Chart.js
```

## 4. Authentication & data access ("what you need to do")

**Service:** `https://landsat.imagery1.arcgis.com/arcgis/rest/services/LandsatC2L2/ImageServer` (subscriber content; anonymous → 499 Token Required; direct override with `LANDSAT_LEVEL_2_ORIGINAL_SERVICE_URL`).

**Approach (ADR 0001, ADR 0006):** Proxy mode uses an ArcGIS hosted service proxy created with `npm run proxy:create` (`createProxies`) and stored in `LANDSAT_LEVEL_2_PROXY_SERVICE_URL`, so visitors do not sign in. Without a proxy URL, OAuth 2.0 **user authentication** with PKCE in a popup using the Location Platform OAuth application item is used. No client secret, no backend.

### User checklist (ArcGIS Location Platform)

1. Use the existing **OAuth 2.0 credentials** application item in `location.arcgis.com` → **My portal** → **Content** (or developer dashboard).
2. In item **Settings → Application → Redirect URLs**, ensure exactly:
   `http://localhost:5173/oauth-callback.html`
   (add production HTTPS callback later, e.g. `https://<host>/oauth-callback.html`).
3. Put the Client ID in `.env.local` (committed `.env.example` shows the key):
   `VITE_ARCGIS_CLIENT_ID=PCiGM2uWAuQgRKe8`
   Do **not** put the client secret in any Vite env variable/browser code.
4. No item-access/privilege selection is required for user authentication; the app inherits the signed-in account's access. Sign in with your **Location Platform account** (the Landsat item license explicitly allows an ArcGIS Developer account — the former name of Location Platform accounts — or an ArcGIS Online organizational subscriber). Every user of the deployed app signs in with their own entitled ArcGIS account.
5. When we run the app for the first time, complete the sign-in popup with your account so we can run the access spike (§6, Phase 0).
6. For anonymous public visitors, create the hosted service proxy with `npm run proxy:create` (`createProxies` REST API) and set `LANDSAT_LEVEL_2_PROXY_SERVICE_URL` to the returned URL (ADR 0006); the app then skips sign-in and uses the proxy for all Landsat requests.

### SDK wiring

- `src/auth/configureOAuth.ts`: `esriConfig.portalUrl = "https://www.arcgis.com"`; `new OAuthInfo({ appId: VITE_ARCGIS_CLIENT_ID, popup: true, popupCallbackUrl: "oauth-callback.html" })`; `IdentityManager.registerOAuthInfos([info])`. Default `flowType: "auto"` → authorization code + PKCE.
- `public/oauth-callback.html`: Esri's standard callback page (`Esri/jsapi-resources/oauth/oauth-callback.html`, used verbatim) that passes the OAuth response to the opener and closes the popup.
- All Landsat REST calls and the map imagery layer go through `@arcgis/core/request` with SDK config so tokens attach automatically. Explicit "Sign in" button calls `IdentityManager.getCredential(serviceUrl)`; identity state shown via small Calcite chip/menu with sign-out.
- Basemap (`gray-vector`) loads with the same signed-in session.

## 5. Analysis pipeline (details in ADRs 0002–0004)

### 5.1 Catalog query

`GET {service}/query` (via SDK request) with:

- `where`: `category = 1` AND date range inclusive (`acquisitiondate` between `timestamp '<start> 00:00:00'` and `timestamp '<end> 23:59:59'`) AND `cloudcover <= threshold/100` AND mission + Tier 1 filter (`name LIKE 'LC08%_T1' OR name LIKE 'LC09%_T1'`; the service's `category` field is raster category and includes Tier 2 scenes).
- `geometry`: transect polyline in WGS84; `geometryType=esriGeometryPolyline`; `spatialRel=esriSpatialRelIntersects`; `returnGeometry=false`.
- `outFields=objectid,name,acquisitiondate,cloudcover,dataset_id,category`; `orderByFields=acquisitiondate`; paginate (`resultRecordCount=1000`, follow `exceededTransferLimit`).
- Dedupe by `objectid` (and `name` if duplicated).

### 5.2 Transect sample points

- Default test transect: Star Ferry Pier, Tsim Sha Tsui `[22.2937, 114.1684]` → Lion Rock Park `[22.3510, 114.1870]` (~6.6 km → ~221 points at 30 m).
- Geodesic total length `L`; `N = min(400, max(30, ceil(L / spacing) + 1))`, spacing selectable 30–300 m (default 30 m); points at equal distances `d_i = i·L/(N−1)` along the WGS84 path; keep `lon, lat, distanceM`.
- Pass all points as one WGS84 **multipoint** per scene so locations are identical across scenes.

### 5.3 Per-scene sampling

For each scene, one request:

```
GET {service}/getSamples
  geometryType=esriGeometryMultipoint&geometry={points, wkid 4326}
  mosaicRule={"mosaicMethod":"esriMosaicLockRaster","lockRasterIds":[objectId],
              "ascending":false,"where":"objectid in (objectId)"}
  outFields=objectid,acquisitiondate,cloudcover&f=json
```

- **One request per scene** (not per point); worker pool 4–6 concurrent; retry once on transient failure; skip + notify on persistent per-scene failure.
- Map samples to points via returned `location` (nearest input point); fall back to `locationId` (0-based) or response order.
- AbortController + run ID cancel stale runs when parameters/transect change; debounce date/cloud changes ~400–500 ms; in-memory cache keyed by `(transect hash, dates, cloud)`.

### 5.4 Parse, mask, derive

- Parse space-separated band values into numbers (comma-separated also accepted); non-numeric/missing → invalid.
- Bands (centralized, verified in spike): Red = B4, NIR = B5, Pixel QA = B8, Surface Temp = B9 (band count 9 or 10 to be confirmed; index constants in `src/services/landsat/bands.ts`).
- **Pixel QA mask:** reject if `(qa & 0b11111) !== 0` → excludes Fill (0), Dilated cloud (1), Cirrus (2), Cloud (3), Cloud shadow (4); keeps Snow (5), Water (7), Clear.
- **NDVI** = `(B5 − B4) / (B5 + B4)`; invalid if denominator 0 or bands missing.
- **LST (°C)** = `ST_K − 273.15`; if service returns raw DN instead of scaled Kelvin, apply `ST_K = DN × 0.00341802 + 149.0` (and SR scaling `DN × 0.0000275 − 0.2` for NDVI) in a single scaling adapter chosen after spike.
- Validate NDVI and LST independently; finite values only.

### 5.5 Composite reducer (per point, per index)

- Observations per point/index = valid values across all selected scenes; masked/absent values excluded (not zero).
- `min`, `median` (mean of two middle values for even count; `null` if empty), `max`.
- Output `TransectPointResult { index, distanceM, lon, lat, ndvi: {min, median, max}, lstCelsius: {min, median, max} }`.
- Scene counts kept internally only; not shown.

## 6. Implementation phases

### Phase 0 — Access spike (before building the full UI)

1. Scaffold Vite React TS app + auth wiring + `public/oauth-callback.html` + minimal "Sign in" screen; run `npm run dev` on port 5173.
2. User signs in via popup with Location Platform account.
3. Script/console checks against the service with the SDK request (or token):
   - `GET {service}?f=json` → 200 metadata.
   - `query` Hong Kong test polyline (2021-01-01 → 2026-01-01, cloud ≤ 0.20, category=1) → confirm scene count, field values (`dataset_id`, `cloudcover` fractional, `category`).
   - `getSamples` on one scene at 3–5 test points with `LockRaster` → confirm band count/order, value units (reflectance/Kelvin vs DN), QA value/bits, `locationId`, response structure.
4. Record findings in ADR 0002/0003 (update "verified" notes and constants). If token rejected (498/499), pause and pick fallback from ADR 0001 before continuing.

**Exit criteria:** authenticated calls succeed and band/scaling/field assumptions confirmed.

### Phase 1 — App shell, map, layers, auth UX

- Project scaffold: Vite React 19 TS, deps (`@arcgis/core`, `@arcgis/map-components`, `@esri/calcite-components`, `chart.js`), `.env.example`, `.gitignore`, TypeScript config, React custom-element type refs.
- `configureOAuth`, `SignInButton`/user chip, sign-out.
- Calcite shell layout: title overlay/nav header, `arcgis-map` centered on Hong Kong (`gray-vector`), zoom control; Layers side panel with `arcgis-layer-list reference-element="map"`.
- Add Transect `GraphicsLayer` (visible) and Landsat `ImageryLayer` (`visible: false`, title "Landsat C2 L2 imagery"); verify layer list shows imagery off by default and toggling on renders with OAuth token (if auth works).
- Bottom translucent panel skeleton with header controls (date pickers defaults, cloud slider default 20, Draw button) and placeholder chart area.

**Exit criteria:** signed-in map displays Hong Kong; layer list behavior correct; auth state visible/discoverable.

### Phase 2 — Drawing & transect state

- `SketchViewModel` polyline draw on Transect layer; Draw button starts sketch; instruction hint; click vertices, double-click/Enter finish, Esc cancel; new completion replaces previous graphic.
- Convert to WGS84; compute geodesic length; generate sample points and distances; state handles new/empty transect.

**Exit criteria:** drawing works, replaces old line, point generation unit-tested.

### Phase 3 — Data pipeline

- `queryScenes`, `bands.ts`, `parseIndices` (QA + NDVI/LST + scaling), `composite` reducer, `sampleTransect`, `getSamples` + pool/abort/retry, `analyzeTransect` orchestrator, cache.
- Wire auto-rerun on date/cloud change (debounced, validated) and on draw completion; progress and cancellation; partial-failure notices.
- Pure-function unit tests for reducer/QA/band math/sampling/where-builder.

**Exit criteria:** test Hong Kong transect returns series per point within reasonable time; no stale results after rapid changes; unit tests pass.

### Phase 4 — Chart & UI polish

- Chart.js dual-axis overlay chart: NDVI left/green, LST °C right/orange; min–max shaded bands (fill between min & max datasets) + median lines; gaps on null; legend; tooltip (min/median/max, no counts).
- Empty/loading/no-scenes/partial-failure/error/signed-out states with Calcite notices/loader; responsive panel sizing; accessibility (labels, keyboard focus, contrast, translucent panel readability).
- Visual check in browser (manual; screenshots only if requested).

**Exit criteria:** full user flow works on the Hong Kong test transect; chart matches ADR 0005.

### Phase 5 — Verification & docs close-out

- Build (`tsc`/`vite build`) clean; unit tests pass.
- Manual acceptance walkthrough (§8).
- Update docs if spike or implementation changes any assumption (ADR status notes).

## 7. Proposed source layout

```
urbanTransect/
  docs/
    plan.md
    glossary.md
    adr/
      0001-authentication-and-data-access.md
      0002-per-pixel-temporal-composite.md
      0003-scene-selection-and-pixel-validity.md
      0004-transect-sampling-and-request-flow.md
      0005-stack-ui-and-chart.md
  public/
    oauth-callback.html
  src/
    main.tsx
    App.tsx
    app.css                 (full-viewport layout + translucent bottom panel)
    vite-env.d.ts           (env types + map/calcite component type refs)
    config.ts               (service URL, defaults, mission where clause)
    auth/
      configureOAuth.ts
    components/
      MapView.tsx           (arcgis-map, layer list, sketch + layers)
      BottomPanel.tsx       (Calcite panel header controls + states)
      TransectChart.tsx     (Chart.js dual-axis overlay)
      TopNav.tsx            (title overlay + sign-in/user chip)
    services/
      landsat/
        bands.ts            (band indices, QA bit constants, scaling adapter)
        queryScenes.ts
        samples.ts          (getSamples request + response parsing)
        indices.ts          (QA mask, NDVI, LST)
        composite.ts        (min/median/max reducer)
        analyzeTransect.ts  (orchestrator: query → sample → reduce, pool/abort)
    lib/
      transect.ts           (geodesic sampling + point distances)
      request.ts            (SDK request helpers)
    types.ts
  tests/ (or colocated *.test.ts) pure-function tests
  .env.example
```

## 8. Acceptance criteria

1. App loads centered on Hong Kong; title overlay at top; Calcite-styled UI; map remains central with a semi-transparent bottom panel over it.
2. Layer list shows the Landsat imagery layer **unchecked/off** by default and the Transect layer; toggling imagery on displays Landsat imagery with the user's sign-in.
3. User can sign in via Location Platform OAuth popup; callback page handles response; signed-in state and sign-out visible; access works against the Landsat service.
4. User can draw a multi-vertex transect (click, double-click or Enter); Esc cancels; new completed draw replaces old and refreshes chart.
5. Default controls show `2021-01-01` → `2026-01-01` and cloud `20%`; changing date/cloud triggers debounced auto-rerun; invalid ranges are rejected inline; in-flight work is cancelled when inputs change.
6. For the Hong Kong test transect, the chart shows NDVI (left, green) and LST °C (right, orange) on one chart with a shaded min–max band and median line for each, against distance in km.
7. Statistics are per-point temporal composite values from Landsat 8+9 Tier 1 scenes with `cloudcover ≤ threshold` and pixel QA excluding fill/dilated cloud/cirrus/cloud/cloud shadow while keeping snow/water; empty observations create gaps.
8. Tooltip shows min/median/max values for both indices (and distance) without scene counts.
9. No-selection, loading, no-scenes, partial-scene-failure, auth error and signed-out states are handled with clear Calcite notices/loaders.
10. Unit tests cover reducer, QA mask, index/scaling parsing, sampling and where-clause construction; build passes.

## 9. Risks and spike questions

| Risk / question | Handling |
| --- | --- |
| Location Platform user token rejected by subscriber service (498/499) | Phase 0 spike; use proxy mode via `npm run proxy:create` (ADR 0006), or fall back to a server-side app-auth proxy. |
| `getSamples` returns 9 or 10 bands / different order / raw DN | Central `bands.ts`; spike verifies; apply USGS scale/offset adapter if needed. |
| `dataset_id` values differ from expected | Verify via query spike; fallback to `name` prefix `LC08%`/`LC09%`. |
| `locationId` base/ordering differs for multipoint | Verify; fallback coordinate/order matching. |
| Large scene counts for long date ranges | Progress, concurrency pool, abort/cancel; inform user while running. |
| OAuth popup blocked or redirect mismatch | Exact redirect URL checklist; popup errors surfaced in Calcite notice; callback page hosted at `/oauth-callback.html`. |
| Imagery layer visible=false still requests/loads slowly | Layer added with visible false; load only when toggled if SDK supports; otherwise acceptable. |
| Calcite 5 + React 19 integration quirks | Direct web components, type refs in `vite-env.d.ts`, events via `onarcgisEventName`/native listeners; follow Esri React template conventions. |

## 10. Next step

User confirms this plan and Phase 0 spike timing. Then scaffold the minimal auth shell, have the user sign in with the Location Platform account, run the access/band spike, update ADRs with verified constants, and proceed to Phases 1–5.
