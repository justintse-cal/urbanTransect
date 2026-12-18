# ADR 0005: Stack, Calcite UI, map components and overlaid dual-axis chart

- **Status:** Accepted
- **Date:** 2026-12-17
- **Deciders:** User, Buffy

## Context

The user agreed to the proposed stack (Vite + React + TypeScript, `@arcgis/map-components` + `@arcgis/core`, Chart.js) and added: **use Calcite for UI designs**. Other confirmed UI decisions:

- map-centric app; semi-transparent title bar overlay at the top (no description under the title), sized to its content with an information icon button next to the title;
- semi-transparent bottom panel over the map containing the chart/controls, controls in the bottom panel header;
- map tools for zoom in/out, a layer list button and address search;
- detailed method text lives in the About dialog (not the chart panel);
- **overlay NDVI and LST on the same chart** to show their relationship (decision #10);
- add the Landsat imagery layer to the **layer list**, visibility **off by default** (#9);
- defaults: dates `2021-01-01` → `2026-01-01`, cloud cover `20%`, debounced auto-rerun;
- draw UX: multi-vertex polyline, click vertices, double-click/Enter finish, new draw replaces old;
- location: Hong Kong.

Current Esri guidance (checked 2026-12):
- SDK 5.2 map components + Calcite 5.2 are designed to work together; using npm, component/Calcite styles load automatically, only app CSS for full-viewport layout is required.
- **`@esri/calcite-components-react` is deprecated in Calcite 5.0**; with React 19's custom-elements support, use `@esri/calcite-components` web components directly in JSX and add type references:
  ```
  /// <reference types="@arcgis/map-components/types/react" />
  /// <reference types="@esri/calcite-components/types/react" />
  ```
- Map components emit custom events following the React 19 `onarcgisEventName` convention (e.g., `onarcgisViewReadyChange`).

## Decision

### Stack and dependencies

- **Vite** + **React 19** + **TypeScript**, npm.
- `@arcgis/core` (5.2.x), `@arcgis/map-components` (5.2.x), `@esri/calcite-components` (5.2.x).
- **Chart.js 4** integrated directly in a React component via canvas ref (no extra wrapper dependency required).
- No Calcite React wrapper (`@esri/calcite-components-react` is deprecated in 5.x).
- Env (`.env.local`, git-ignored; `.env.example` committed):
  - `VITE_ARCGIS_CLIENT_ID=PCiGM2uWAuQgRKe8` (sign-in mode)
  - `LANDSAT_LEVEL_2_PROXY_SERVICE_URL=<hosted proxy URL>` (optional; proxy mode, written by `npm run proxy:create`; ADR 0006)
  - `LANDSAT_LEVEL_2_ORIGINAL_SERVICE_URL=https://landsat.imagery1.arcgis.com/arcgis/rest/services/LandsatC2L2/ImageServer` (optional direct override)
- Static SPA build (`npm run build` → `dist/`), deployable to any static HTTPS host; production OAuth redirect URL `https://<host>/oauth-callback.html` added to the Location Platform OAuth item then.

### Auth plumbing

`src/auth/configureOAuth.ts` per ADR 0001, called before rendering the app. Sign-in button in the top overlay/navigation calls `IdentityManager.getCredential(serviceUrl)`; signed-in user is shown via a Calcite chip/menu with sign-out action. Requests to the Landsat service use `@arcgis/core/request`.

### Layout (Calcite Shell + Map components)

```
.app (full viewport)
├─ arcgis-map id="map" (full viewport, Esri Imagery Hybrid basemap, Hong Kong center)
├─ top overlay: .title-panel (semi-transparent, backdrop blur, like the bottom panel)
│    brand: title "Urban Transect" (heading level 1, no description) + information
│           icon button opening the About dialog
│    actions: sign-in / user chip (sign-in mode only)
├─ .map-tools (below title, left): <arcgis-zoom> + layer list button
├─ .map-search (below title, right): <arcgis-search reference-element="map">
├─ .layers-panel (toggled by the layer list button)
│    calcite-panel heading="Layers" closable
│      <arcgis-layer-list reference-element="map">
├─ bottom overlay: translucent panel (~260–320px tall, max-width ~1200px, centered,
│    background semi-transparent + backdrop blur, positioned above bottom map edge)
│    ├─ header row (controls, per decision #11):
│    │    calcite-input-date-picker (start) – calcite-input-date-picker (end)
│    │    calcite-label + calcite-slider (cloud cover %, 0–100, default 20)
│    │    calcite-button "Draw transect" (starts polyline sketch)
│    │    inline progress / status
│    └─ chart area: Chart.js canvas (or empty/loading/error state)
└─ About dialog: <calcite-dialog> with description, data, method, band assignments,
     sampling/composite and attribution sections
```

- **Title bar** is a fixed translucent overlay (same surface as the bottom panel), shortened to fit its content; the information icon button sits next to the app title and opens the About dialog, which holds the detailed method text moved out of the chart panel.
- **Bottom panel** is a Calcite-styled translucent surface overlaying the lower part of the map (not a solid docked footer), so the map stays visible behind/above it; controls sit in its header row.
- **Map tools** sit below the title overlay: ESRI Zoom component (zoom in/out), layer list toggle, and Search component for address geocoding.
- **Layer list** in a collapsible Calcite panel ("Layers"), toggled by the map-tool button. Layers:
  - `ImageryLayer` — Landsat C2 L2 (`title: "Landsat C2 L2 imagery"`, `url` from env/service URL, **`visible: false` by default**), so it appears unchecked/off in the layer list; toggling it on shows the service's default mosaic using the signed-in token.
  - `GraphicsLayer` — "Transect" with the drawn polyline, visible.
  - (Basemap is not an operational layer; not part of the layer list.)
- Use Calcite components throughout: shell, navigation/logo, panel, date pickers, slider, buttons, loader, notice/alert, chips, icons.
- Light theme; colors from Calcite tokens; chart palette aligned with Calcite semantic colors (green for NDVI, orange/red for LST).

### Drawing (transect)

- `SketchViewModel` bound to the Transect `GraphicsLayer` with `polyline` tool:
  - click adds vertices; double-click or Enter finishes; Esc cancels.
  - Starting a new draw (button) or completing a new line replaces the old transect graphic; cancel keeps the old one.
  - Sketch layer symbol: clear 3px line in a high-contrast color (e.g., blue/teal) with optional white casing.
- On create completion, normalize geometry → update state → trigger analysis.

### Chart — overlaid NDVI and LST (dual y-axes)

Single Chart.js line chart (not stacked), plotted against **distance along transect (km)**:

- **x-axis:** distance along transect from start vertex; tick format km (1 decimal).
- **left y-axis (y1):** NDVI; suggested range `−0.2 … 1.0` (auto-expand if data requires); green.
- **right y-axis (y2):** LST in **°C**; fitted to the median profile with padding and nice tick steps (ignoring extreme min–max outliers so the line stays readable); orange/red.
- **Datasets (6 total, `spanGaps: false`, `pointRadius: 0`, straight segments):**
  1. NDVI upper bound (no line) + NDVI lower bound filled between the two → semi-transparent green **min–max band**; no legend entries for bound helper datasets.
  2. NDVI median line (y1) — solid green, 2px; label "NDVI median (min–max band)".
  3. LST upper bound + LST lower bound filled between → semi-transparent orange **min–max band** on y2.
  4. LST median line (y2) — solid orange/red, 2px; label "LST median (°C, min–max band)".
- **Fill implementation:** Chart.js `fill: { target: '<index of lower dataset>', above: ..., below: ... }` with hidden border/points on bounds; or a small custom plugin if needed to keep legend clean. Null stats break band and line (gap at invalid points).
- **Tooltip:** on nearest x index, show distance and both indices' median values, units (°C for LST), formatted NDVI 3 decimals, LST 1 decimal. **No scene counts, no min/max text.** Hovering also highlights the corresponding sample point on the map.
- **Legend:** show NDVI median (green), NDVI min–max band (green swatch), LST median (orange), LST min–max band (orange); clicking toggles series (default Chart.js legend behavior, using pointStyle rect for bands).
- Chart sits inside the bottom panel below its control header; height ~200–260px responsive width.

### UI states

- **Signed out:** map + title + layer list still present; bottom panel shows a sign-in prompt (Calcite button) explaining the Landsat service requires sign-in, plus controls disabled.
- **No transect:** chart area shows "Draw a transect on the map to see NDVI and LST min / median / max."
- **Loading:** Calcite loader + progress text; prior chart dimmed or cleared.
- **No scenes:** Calcite notice in chart area with the empty-state message.
- **Partial scene failures:** non-blocking Calcite notice; chart still renders from available scenes.
- **Errors:** service/auth error notice with retry guidance.

### Testing / verification

- Pure function tests (Vitest or Node's test runner; lightweight) for: median/min/max reducer incl. even counts/empty sets; QA bitmask (fill/cloud/shadow/cirrus/dilated rejected; snow/water kept); band parsing and unit scaling; transect point generation (clamp 30–400, distance spacing, multi-vertex paths); scene where-clause builder.
- Manual browser check (no browser automation required): sign-in popup works, Hong Kong map loads, layer list shows Landsat layer off-by-default, draw transect (click/double-click/Enter), chart overlays NDVI+LST with bands, tooltip has no counts, changing dates/cloud reruns and cancels stale requests.

## Consequences

- The app uses current Esri component patterns (React 19 custom elements, Calcite 5 direct imports, map components) and needs no React wrapper library.
- One chart shows both indices on separate scales so their spatial relationship along the transect is directly comparable; dual axes require clear axis coloring and legend labels to avoid misreading.
- Calcite handles accessibility, theming and controls; minimal custom CSS is limited to full-viewport layout and the translucent bottom-panel surface.
- Chart.js and Calcite add bundle size typical of an ArcGIS SDK app; acceptable for this tool.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Stacked NDVI and LST panels | User explicitly asked to overlay both on the same chart (decision #10). |
| `@esri/calcite-components-react` | Deprecated in Calcite 5.0; React 19 handles custom elements natively. |
| `@arcgis/charts-components` / Esri charts | Chart.js was already agreed and gives direct control over min–max fill bands and dual axes. |
| Solid docked footer instead of overlay | User specified a semi-transparent bottom panel over the map. |
| D3 / Vega | Heavier for simple band+line chart; Chart.js agreed. |
