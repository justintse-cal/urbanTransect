# ADR 0002: Temporal composite approach — per-pixel reducer (min / median / max) evaluated at transect pixels

- **Status:** Accepted
- **Date:** 2026-12-17
- **Deciders:** User, Buffy

## Context

The user asked for a **composite image approach, like a Google Earth Engine reducer**: over the selected time range and cloud-cover threshold, compute for **each pixel** the temporal max, median and min of NDVI and of Land Surface Temperature (LST), then display those statistics along a user-drawn transect.

The Landsat C2 L2 ImageServer is a mosaic/dynamic image service, not a multidimensional raster with a server-side temporal reducer exposed through `renderingRule`. Its `getSamples` operation supports a `mosaicRule` (including `esriMosaicLockRaster` to isolate one scene) but no `renderingRule` or per-collection reducer parameter. Server-side composite generation in Esri's stack (Raster Analysis `GenerateRaster` / raster-function templates like *Create Cloud Free Image Composite with Landsat Level-2*, `Cell Statistics`, temporal statistics) requires an ArcGIS Online organization with raster analysis privileges and consumes credits; that does not fit the Location Platform account (see ADR 0001).

The reference app computes NDVI/LST for point samples by requesting raw band values per scene with `LockRaster` and doing the math in JavaScript.

## Decision

Implement the composite semantics **client-side at each transect sample pixel**, using one `getSamples` request per scene over a multipoint of all transect sample points.

For each index `I ∈ { NDVI, LST }`, each sample point `p`, and the set `S` of scenes matching the filters (ADR 0003):

```
V_I(p) = { value_I(s, p) | s ∈ S, p lies inside s's footprint,
                            pixel QA valid, value_I finite }

min_I(p)    = min V_I(p)
median_I(p) = median V_I(p)     (middle value; mean of two middle values for even |V|)
max_I(p)    = max V_I(p)
```

- Masked/invalid pixels are **excluded** from `V_I(p)` (GEE `updateMask` semantics), not counted as zero.
- If `V_I(p)` is empty, all three statistics are `null` → gap in the chart at that point.
- If `|V_I(p)| = 1`, min = median = max = that value.
- The three functions are the **min, median and max composites** (three surfaces per index), evaluated at the transect's sampled pixels instead of materializing full 2-D composite rasters. This is mathematically identical to:
  ```js
  collection.map(addIndices).reduce(ee.Reducer.min())     // etc.
  // then sampling the three composite images along the transect
  ```
  The chart plots the three composite surfaces' values along the line (median line, min–max shaded band).
- Index formulas (per scene pixel):
  - `NDVI = (B5 − B4) / (B5 + B4)` (NIR = Band 5, Red = Band 4); invalid if denominator is 0 or either band is missing/non-finite.
  - `LST(°C) = ST_Kelvin − 273.15`, where `ST_Kelvin` is Band 9. If the service returns scaled Kelvin, use it directly; if raw DN, apply `K = DN × 0.00341802 + 149.0` (spike verifies which — see ADR 0003).
- The scene count `|V_I(p)|` is kept internally for validity but is **not displayed** (per user decision #4).
- No outlier trimming beyond fill/nodata/QA masking (decision #5).

## Request shape

One request per selected scene, all points in one multipoint geometry:

```
GET {serviceUrl}/getSamples
  geometryType=esriGeometryMultipoint
  geometry={"points":[[lon,lat],...],"spatialReference":{"wkid":4326}}
  mosaicRule={"mosaicMethod":"esriMosaicLockRaster","lockRasterIds":[objectId],
              "ascending":false,"where":"objectid in (objectId)"}
  outFields=objectid,acquisitiondate,cloudcover
  f=json
```

- **Multipoint, not polyline+`sampleCount`**: per REST docs, points in a multipoint are sampled directly, so we control exact geodesic spacing (ADR 0004) and every scene is sampled at identical locations, so rows align across scenes.
- `getSamples` samples the intersection of the geometry with the raster footprint filtered by the mosaic rule; points outside a scene, or with no valid pixel, simply produce no sample (or NoData) for that scene — handled as missing observations.
- `returnFirstValueOnly` default `true` is fine because the LockRaster rule leaves one raster; `rasterId` confirms the scene.
- The result's `locationId` maps each sample back to its input point index (verify 1-based vs 0-based in the spike; match by order/location as a fallback).

## Why not true server-side composite images in v1

- The ImageServer does not expose an arbitrary temporal reducer to `getSamples`.
- Raster Analysis composite templates need ArcGIS Online org privileges/credits, not Location Platform.
- Creating persistent composite layers would add storage, credit consumption, asynchronous jobs and hosting concerns for no gain on the chart, which only needs values at transect points.

If Esri later exposes a service-side reducer/rendering rule, it can replace the internals of `analyzeTransect` behind the same result type (`TransectPointResult[]`) without UI changes.

## Consequences

- Requests scale with **number of scenes**, not scenes × points (one request per scene, up to 400 points each).
- Per-pixel temporal statistics are identical in definition to the GEE reducer, but only evaluated at the sampled pixels along the transect (one Landsat pixel per point, nearest-neighbour sampling at native grid; no resampling grid is materialized).
- Different scenes have different valid observation counts per point due to cloud masks and footprint edges — the composite naturally uses each point's valid observations, exactly like a masked GEE reducer.
- Raw band values arrive from `getSamples`; all index math, QA masking and statistics run in typed pure functions in the browser (unit-testable).
- Sampling 300–400 points over hundreds of scenes is I/O-heavy only at the per-scene request level; mitigated by concurrency limits, cancellation and per-scene skipping (ADR 0004).

## Alternatives considered

| Option | Reason rejected / deferred |
| --- | --- |
| Server-side Raster Analysis composite rasters | Requires ArcGIS Online org raster analysis privileges and credits; not available on Location Platform; heavy. |
| `identify` per scene × per point | N×M requests (hundreds × hundreds); far slower than one `getSamples` per scene. |
| Polyline + `sampleCount` per scene | Sample locations are approximate/server-chosen along the path; alignment across scenes must be verified and matching is fragile. Multipoint gives exact controlled points. |
| Default dynamic mosaic (single fused image) | Would not give per-pixel temporal min/median/max over the user's date range and cloud filter. |
| GEE / external compute | User specified ArcGIS Maps SDK + the Landsat ArcGIS service. |
