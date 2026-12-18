# ADR 0003: Scene selection, per-pixel validity and index formulas

- **Status:** Accepted (exact field values, band count/order and unit scaling verified in spike)
- **Date:** 2026-12-17
- **Deciders:** User, Buffy

## Context

The composite (ADR 0002) is built from Landsat 8/9 Collection 2 Level-2 scenes intersecting the transect, filtered by date range and scene-level cloud cover, and then by per-pixel quality flags. The user agreed (answers #2, #3, #5) to:

- scene `cloudcover` filter plus per-pixel QA mask;
- exclude fill, dilated cloud, cirrus, cloud and cloud shadow; keep snow and water;
- Landsat 8 and 9 only, Tier 1 (`name` suffix `_T1`);
- drop fill/nodata only (no statistical outlier rejection);
- use multiple scenes without displaying scene counts.

## Decision

### Scene catalog query

Issued through the SDK request module (OAuth token attached) against `{serviceUrl}/query`:

```
GET {serviceUrl}/query
  where = category = 1
          AND acquisitiondate >= timestamp '<start> 00:00:00'
          AND acquisitiondate <= timestamp '<end> 23:59:59'
          AND cloudcover <= <thresholdPercent / 100>
          AND <Landsat 8/9 mission filter>
  geometry=<transect polyline, WGS84, inSR=4326>
  geometryType=esriGeometryPolyline
  spatialRel=esriSpatialRelIntersects
  returnGeometry=false
  outFields=objectid,name,acquisitiondate,cloudcover,dataset_id,category
  orderByFields=acquisitiondate
  resultRecordCount=1000
  f=json
```

Rules:

- **Dates:** inclusive calendar days; UI value `YYYY-MM-DD` becomes `timestamp '<date> 00:00:00'` for start and `timestamp '<date> 23:59:59'` for end. Defaults `2021-01-01` → `2026-01-01`.
- **Cloud cover:** the service field `cloudcover` is a **fraction 0–1** (reference app multiplies by 100 for display). UI threshold is percent `0–100` (default 20), sent as `thresholdPercent / 100` with `<=`. Scene-level filter only; pixel-level masking is separate.
- **Mission filter:** Landsat 8 + 9 only. Use the `dataset_id` field (values verified in spike; expected Landsat 8/9 identifiers). If value matching is uncertain, fall back to `name` prefix `LC08%` / `LC09%`, which encodes satellite in characters 3–4 of the product ID. Configure centrally as `MISSIONS_WHERE`.
- **Tier:** the product ID suffix `_T1` (`name LIKE 'LC08%_T1' OR name LIKE 'LC09%_T1'`). `category = 1` is the service's **raster category** (1 = Primary) and still returned Tier 2 scenes in the live catalog, so it is not a tier filter; it is kept only to exclude overview rasters.
- **Footprint:** `esriSpatialRelIntersects` with the transect polyline returns all scenes whose footprint touches the line; per-point footprint gaps are handled naturally when sampling (a scene simply has no sample at uncovered points).
- **Pagination:** follow `exceededTransferLimit` with `resultOffset` using the same ordering until all rows are read (cap at 1000 per page).
- **Dedup:** by `objectid`; additionally drop duplicate `name` values if the catalog returns the same product twice (verify).
- Scenes are sorted by `acquisitiondate` for deterministic behavior; ordering does not affect min/median/max.

### Per-pixel validity (Pixel QA, Band 8)

For each sampled pixel, parse the Pixel QA integer (`0–65535`). Reject the pixel if any of the five low bits is set:

| Bit (LSB = 0) | Flag | Treatment |
| --- | --- | --- |
| 0 | Fill | **Reject** |
| 1 | Dilated cloud | **Reject** |
| 2 | Cirrus | **Reject** |
| 3 | Cloud | **Reject** |
| 4 | Cloud shadow | **Reject** |
| 5 | Snow | Keep |
| 6 | Clear | Informational; all of bits 0–4 must be 0 for the pixel to pass |
| 7 | Water | Keep |
| 8–15 | Confidence bits | Not used for masking |

Equivalent check: `qa != null && (qa & 0b11111) === 0` (and QA itself must be numeric).

Additional validity rules:

- Parse `value` by splitting on whitespace (or commas); if the string is empty, null, or any required band token is non-numeric (`NoData`, blank, etc.), that observation is invalid. All 10 bands are required.
- A sample with no row for a point (outside that scene's footprint) contributes no observation at that point.
- NDVI and LST are validated **independently** per scene pixel: if only one index's bands are valid, only that index receives the observation.
- Values must be finite; NDVI denominator `B5 + B4 == 0` → invalid NDVI; LST must be finite and `> 0 K` before conversion.
- Snow and water are retained, so negative/low NDVI water pixels and cool water LST remain in the composites.
- Surface Temperature QA (Band 10, ST_QA) is fixed and required for LST: it holds the ST uncertainty in Kelvin (0.01 scale). A missing, non-finite, zero or negative value (e.g. fill -9999) invalidates only the LST observation; NDVI is still kept if Pixel QA and the reflectance bands are valid.
- Band assignments are fixed (not user configurable): Red = Band 4, NIR = Band 5, Pixel QA = Band 8, ST = Band 9 (Kelvin), ST QA = Band 10.

### Band layout, scaling and units (verify in spike)

Landsat C2 L2 item description lists bands 1–10:

| 1-based band | Content |
| --- | --- |
| 1 | Coastal aerosol |
| 2 | Blue |
| 3 | Green |
| 4 | Red |
| 5 | NIR |
| 6 | SWIR 1 |
| 7 | SWIR 2 |
| 8 | Pixel QA |
| 9 | Surface Temperature (Kelvin) |
| 10 | Surface Temperature QA |

Live `getSamples` on this service returns **10 space-separated** values `[B1..B7, Pixel QA (B8), ST (B9), ST QA (B10)]` (e.g. `0.043567501 0.059682500 … 21952.000000000 294.330810547 234.000000000`). The live spike confirmed the count, order, space-separated format, scaled reflectance/Kelvin values, and 0-based `locationId`; constants live in `src/services/landsat/bands.ts`. The B10 sample value 234 is raw DN for 2.34 K uncertainty.

Units:

- The Living Atlas item description says the USGS scale/offset is applied dynamically to the imagery, providing floating-point surface reflectance and surface temperature. The reference app also uses returned B4/B5 directly for NDVI and treats B9 as Kelvin (`°C = B9 − 273.15`).
- Spike confirmation needed: log parsed values for one Hong Kong scene. Expected: B4, B5 in `0–1` reflectance; B9 in roughly `250–330 K`; QA in `0–65535`.
- If instead raw DNs are returned, apply the USGS Collection 2 Level-2 scaling in one adapter:
  - Surface reflectance: `SR = DN × 0.0000275 − 0.2`
  - Surface temperature: `ST_K = DN × 0.00341802 + 149.0`
  - Then NDVI from scaled reflectance and `LST = ST_K − 273.15`.
- All stored/displayed LST values are in **°C**. NDVI is unitless, emitted at full precision and displayed to 3 decimals; LST displayed to 1 decimal.

## Consequences

- Selection is deterministic and entirely client-driven through the public REST API; no server-side jobs.
- Scene-level `cloudcover` only reduces the candidate stack; cloud-free observations come from the per-pixel QA mask, so a scene with 30% cloud over the region can still contribute clear pixels along the transect — but it is excluded if its catalog cloud cover exceeds the threshold, as the user chose.
- Different points can use different numbers of scenes; gaps appear where no valid observations exist (no scene count shown).
- The mission filter and QA constants are centralized so spike findings only change one file and docs.

## Open spike checks

1. `dataset_id` values for Landsat 8/9 (or use `name` prefixes).
2. `getSamples` band count and order (9 vs 10 values).
3. Whether values are scaled reflectance/Kelvin or raw DN.
4. Whether `cloudcover` is fractional on this service (reference says yes).
5. `locationId` base and ordering for multipoint responses — verified live: 0-based, matching input order.
