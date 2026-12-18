# ADR 0004: Transect sampling, request flow and cancellation

- **Status:** Accepted
- **Date:** 2026-12-17
- **Deciders:** User, Buffy

## Context

The analysis samples a user-drawn polyline and needs stable, evenly spaced points along the line so that every scene is sampled at identical locations and the chart's x-axis is truthful geodesic distance. Point spacing is user-selectable (30–300 m, default 30 m = Landsat spatial resolution; 30–400 points; multiple scenes; no scene counts shown) and the drawing UX is a multi-vertex polyline (click vertices, double-click/Enter to finish, new draw replaces old).

## Decision

### Transect input

- Drawn with `SketchViewModel` on a `GraphicsLayer` ("Transect") using the `polyline` draw tool: click to add vertices, double-click or Enter completes (built-in SketchViewModel gestures), Esc cancels. On completion, the new polyline **replaces** the previous transect graphic; map and chart update from the new line. Cancel leaves the existing transect untouched.
- Store the polyline geometry in the app state (WGS84 normalized paths for analysis + original for display).
- Default map view: **Hong Kong** — center approximately `[114.17, 22.32]`, zoom ~11, Esri **Imagery Hybrid** basemap (World Imagery + vector Hybrid Reference Layer, built from public ArcGIS Online services).
- Verification transect (for the spike and manual tests): **Star Ferry Pier, Tsim Sha Tsui `[22.2937, 114.1684]` → Lion Rock Park `[22.3510, 114.1870]`** (~6.6 km, dense urban → vegetated hillside).

### Sample point generation

1. Convert polyline vertices to WGS84.
2. Compute cumulative geodesic length of the line (via SDK `geometryEngine.geodesicLength` / `@arcgis/core/geometry/geometryEngine`; sum per segment). `L = total length in metres`.
3. Number of points:
   ```
   target = ceil(L / spacing) + 1
   N = min(400, max(30, target))
   ```
   `spacing` defaults to 30 m and is user-adjustable from 30 to 300 m. This gives the chosen spacing on typical transects, never fewer than 30 points (short lines get denser spacing) and never more than 400 points (long lines get wider spacing).
4. Distances `d_i = i × L / (N − 1)` for `i = 0 … N−1`.
5. Points at each `d_i` by walking the WGS84 path segments with geodesic segment lengths and linearly interpolating within the segment (city-scale precision adequate). Fallback if a single point would be emitted: never — `N ≥ 30`.
6. Build a WGS84 multipoint (`esriGeometryMultipoint`) of all `N` points. Keep `{ index, lon, lat, distanceM }` as the canonical point list.

### Scene sampling flow

```
analyzeTransect(transect, { startDate, endDate, cloudPercent }, signal):
  1. scenes = queryScenes(serviceUrl, transect, filters)        // ADR 0003
  2. points = sampleTransect(transect)                           // this ADR
  3. if scenes.length === 0 → return empty result state
  4. for each scene (pool of 4–6 concurrent requests):
       samples = getSamplesForScene(serviceUrl, scene.objectId, points, signal)
       perPointObservations[i] += parseAndValidate(samples, scene)
  5. reduce per point: min/median/max for NDVI and LST (ADR 0002)
  6. return TransectPointResult[N]
```

- Requests go through the SDK request module (`@arcgis/core/request`) so the OAuth token is attached and 498/499 responses can trigger the IdentityManager flow.
- **One `getSamples` per scene** with the full multipoint; never one request per point×scene.
- Map response rows to points by nearest returned `location` to the input point; if `location` is absent, fall back to `locationId` (verified live: 0-based) or response order.
- Parse bands and apply Pixel QA per sample (ADR 0003); collect NDVI and LST observations per point.

### Concurrency, cancellation and reruns

- Simple worker pool: 4–6 concurrent scene requests; retry a failed scene once (exponential-ish delay) on network/429/5xx; on final failure skip that scene and continue, surfacing a non-blocking notice ("N of M scenes could not be sampled") rather than failing the whole run.
- **Abort/cancel:** every analysis run has an `AbortController` and a monotonically increasing run ID. Changing the date range, cloud threshold, or transect, or starting a new draw, aborts the in-flight run and discards stale results.
- **Auto-rerun:** date/cloud changes debounce ~400–500 ms, validate inputs, then rerun automatically (decision #11). The Draw action triggers an immediate run on completion. A manual "Refresh" is unnecessary.
- **Progress:** subtle inline progress ("Sampling scenes… 12 / 48") in the bottom panel while running; no per-point scene counts.
- **Caching:** an in-memory cache keyed by `(transect geometry hash, startDate, endDate, cloudPercent)` avoids repeat work for unchanged inputs; option to also cache the scene catalog by `(transect hash, dates, cloud)`. No persistence required.

### Result and edge cases

```ts
type Stat = { min: number | null; median: number | null; max: number | null };
type TransectPointResult = {
  index: number;
  distanceM: number;
  lon: number;
  lat: number;
  ndvi: Stat;
  lstCelsius: Stat;
};
```

- Invalid input (empty transect end date < start date, cloud outside 0–100) → inline validation message, no request.
- No matching scenes → empty-state message: "No Landsat 8/9 Tier 1 scenes match these filters for this transect." Chart cleared, no error styling.
- Scenes exist but every point/stat is null (all masked/outside) → chart with gaps plus a notice explaining no valid observations.
- Very long date ranges may produce many scenes; progress + cancel keep the UI responsive. No hard scene cap in v1.

## Consequences

- Request count = number of scenes (e.g., ~40–100 for 5 years over Hong Kong with cloud ≤ 20%), each a few ms–tens of ms of server work — acceptable without a backend.
- All points share identical sample coordinates across scenes, so the composite per point is consistent and reproducible.
- A failed single scene only slightly reduces the observation pool; the user is informed but results remain usable.
- No scene counts or coverage indicators are shown in the tooltip, per decision #4.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Polyline + `sampleCount=N` per scene | Approximate sample positions generated by the server; alignment across scenes fragile; distance spacing not guaranteed geodesic. Multipoint gives exact control. |
| One getSamples per point per scene | Orders of magnitude more requests. |
| `getSamples` with multiple locked scenes in one mosaic rule | `getSamples` returns per-raster samples only for visible/selected; still needs per-scene separation for temporal observation arrays; LockRaster single-scene requests are simpler and map `rasterId` deterministically. |
| Server-side sampling or export | Not needed for chart, adds backend/complexity. |
