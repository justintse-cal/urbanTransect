# Glossary — Urban Transect (NDVI & LST)

Terms used in `docs/plan.md` and the ADRs. Definitions describe how this project uses each term.

## Landsat & data products

**Landsat Collection 2 Level-2 (C2 L2)** — USGS science products derived from Landsat imagery: atmospherically corrected **surface reflectance** (bands 1–7) and **surface temperature** (band 9) plus quality bands (Pixel QA, Surface Temperature QA). Accessed here through the ArcGIS Living Atlas image service *Landsat Level-2* (item `bd6b545b95654d91a0b7faf7b5e010f5`).

**Landsat C2 L2 ImageServer** — The ArcGIS dynamic image service at `https://landsat.imagery1.arcgis.com/arcgis/rest/services/LandsatC2L2/ImageServer`. It is Living Atlas **subscriber content**: requests require an access token (anonymous calls return error 499 "Token Required"). Provides REST operations including `query` (scene catalog) and `getSamples` (pixel values).

**Scene** — One Landsat acquisition (one product, one row in the image service catalog), identified by `objectid` and `name` (product ID, e.g. `LC08_…`). A scene is the unit that is filtered by date, cloud cover and mission.

**Scene catalog** — The set of scenes returned by the service's `query` operation for the transect and filters. Scene attributes used: `objectid`, `name`, `acquisitiondate`, `cloudcover`, `dataset_id`, `category`. Tier 1 is selected by the product ID suffix `_T1`.

**Tier 1 (`name` suffix `_T1`)** — Landsat scenes meeting geometric/radiometric quality criteria, suitable for time-series analysis. Only Tier 1 scenes are used. The service's `category` field is the **raster category** (1 = Primary) and still includes Tier 2 scenes; `category = 1` is kept only to select primary rasters.

**Mission filter** — Restricts the catalog to Landsat 8 and Landsat 9 (OLI/TIRS), excluding Landsat 4/5/7.

**Cloud cover (`cloudcover`)** — Scene-level attribute stored by the service as a **fraction 0–1**; displayed/specified in the UI as a percent 0–100. Scenes with `cloudcover > threshold` are excluded from the stack.

**Pixel QA band (Band 8)** — 16-bit bit-packed quality band per pixel. Bits used here: 0 Fill, 1 Dilated cloud, 2 Cirrus, 3 Cloud, 4 Cloud shadow, 5 Snow, 6 Clear, 7 Water. Bits 0–4 set → pixel invalid (both NDVI and LST); snow and water are kept.

**Surface reflectance (SR)** — Bottom-of-atmosphere reflectance (unitless, roughly 0–1) used for NDVI (Red = Band 4, NIR = Band 5).

**Surface temperature (ST, Band 9)** — Land surface temperature, in Kelvin in the source product; converted to degrees Celsius. If raw DN is returned, `K = DN × 0.00341802 + 149.0` (spike verifies scaling).

**Surface temperature QA band (Band 10, ST_QA)** — Per-pixel uncertainty of Band 9 in Kelvin (scale factor 0.01; 0 or fill -9999 means no valid ST). Required for an LST observation.

**NDVI (Normalized Difference Vegetation Index)** — `(NIR − Red) / (NIR + Red)` = `(B5 − B4) / (B5 + B4)`. Unitless, theoretically −1 … 1; higher = more green vegetation. Invalid when `B4 + B5 = 0`.

**LST (Land Surface Temperature)** — Surface temperature in **°C** = `ST_Kelvin − 273.15`. Displayed to 1 decimal.

**WRS path/row** — Landsat Worldwide Reference System tile coordinates (not used as a filter; informational).

## Composite & statistics

**Temporal composite / per-pixel reducer** — Applying a statistic (min, median or max) to each pixel's valid observations across all selected scenes, equivalent to a GEE `ImageCollection.reduce(ee.Reducer.min/median/max())`. Here evaluated at the transect sample pixels rather than materializing raster composites.

**Observation** — One valid value of an index (NDVI or LST) at one sample point from one scene. Invalid/masked/absent scene values do not become observations.

**Valid observation set `V_I(p)`** — For index `I` and sample point `p`, the collection of valid observations across scenes (pixel QA clear, finite value, point inside scene footprint). Masked values are excluded, not treated as zero.

**Min composite** — Per pixel, the minimum valid observation across scenes.

**Median composite** — Per pixel, the median valid observation across scenes: middle value when the count is odd, mean of the two middle values when even. Undefined when there are no observations.

**Max composite** — Per pixel, the maximum valid observation across scenes.

**Composite band (min–max band)** — The shaded region between the min and max composites along the transect, representing temporal spread per point.

**Median line** — The line of median composite values along the transect.

**Scene count** — `|V_I(p)|`, kept internally only. Not displayed in the tooltip (user decision #4).

**Outlier handling** — Only fill/NoData/QA-invalid pixels are dropped; no statistical outlier trimming.

## Sampling & geometry

**Transect** — The user-drawn polyline. Direction is from first vertex to last vertex.

**Sample point** — A point placed at equal geodesic intervals along the transect polyline; Landsat pixels at these points are sampled for every scene.

**Sample spacing / point count** — User-selectable spacing (30–300 m, default 30 m = Landsat spatial resolution); point count = `clamp(ceil(L / spacing) + 1, 30, 400)` where `L` is transect length in metres.

**Distance along transect** — Geodesic distance from the transect start to a sample point, in metres internally and kilometres on the chart x-axis.

**Geodesic length** — Distance measured along the ellipsoid (via SDK `geometryEngine.geodesicLength`), as opposed to planar/web-Mercator distance.

**Test transect (Hong Kong)** — Verification line from Star Ferry Pier, Tsim Sha Tsui `[22.2937, 114.1684]` to Lion Rock Park `[22.3510, 114.1870]` (~6.6 km).

## ArcGIS REST & SDK

**ImageServer `query`** — REST operation listing scene catalog features (raster items) intersecting the geometry and matching a `where` clause; returns scene attributes used for selection.

**ImageServer `getSamples`** — REST operation returning pixel values at a point, multipoint, polyline, polygon or envelope. For a multipoint, the input points are sampled directly. Supports `mosaicRule`, `outFields`, `pixelSize`. Response entries include `location`, `value` (space-separated band values), `rasterId`, `resolution`, `locationId` (0-based input point index), `attributes`. No `renderingRule` parameter is documented for it.

**Mosaic rule** — Rule selecting/ordering rasters in the image service. Here: `LockRaster`.

**LockRaster (`esriMosaicLockRaster`)** — Mosaic method that restricts the service to specific raster IDs (`lockRasterIds: [objectId]`), so a request samples exactly one scene.

**Multipoint** — Geometry type with multiple point coordinates; used in one `getSamples` call per scene so all transect points share the same locations.

**Band value string** — The `value` field returned by `getSamples`: space-separated band values for the sampled pixel (10 bands on Landsat C2 L2, e.g. `0.0435 0.0596 … 21952.0 294.33 234.0`).

**`@arcgis/core`** — ArcGIS Maps SDK for JavaScript core API (map, layers, geometry, identity, request).

**Map components (`@arcgis/map-components`)** — ArcGIS SDK web components such as `<arcgis-map>`, `<arcgis-zoom>`, `<arcgis-layer-list>`; can be linked to the map via `reference-element`.

**Calcite Design System (`@esri/calcite-components`)** — Esri's UI web-component library used for layout, controls, notices and styling. Version 5.x; React wrapper deprecated in 5.0, so components are used directly with React 19.

**Imagery layer (`ImageryLayer`)** — SDK layer for ArcGIS image services; here the Landsat C2 L2 service added to the map and layer list with `visible: false` by default.

**Layer list** — Map UI listing operational layers with visibility toggles; includes the Landsat imagery layer (off by default) and the Transect graphics layer.

**Graphics layer** — In-memory layer holding the drawn transect polyline.

**SketchViewModel** — SDK drawing logic for creating/editing graphics on a graphics layer; used for the polyline transect (click vertices, double-click/Enter completes, Esc cancels).

## Authentication & access

**ArcGIS Location Platform** — Esri developer PaaS subscription (formerly ArcGIS Developer subscription) with a Location Platform account, developer credentials (API keys / OAuth 2.0 credentials), and access to location services and content per account entitlements.

**Subscriber content** — Living Atlas layers/services published by Esri that require an ArcGIS Online organizational subscription or an ArcGIS Developer/Location Platform account; Landsat Level-2 is subscriber content.

**OAuth 2.0 credentials (application item)** — The Location Platform portal item holding the Client ID, optional Client Secret, and configured redirect URLs; created via developer credentials / OAuth credentials.

**Client ID** — Public identifier of the OAuth app (`PCiGM2uWAuQgRKe8`); supplied via `VITE_ARCGIS_CLIENT_ID`.

**Client secret** — Secret paired with the Client ID for app authentication; **not used in the browser app**.

**Redirect URL / callback URL** — URL the OAuth authorization server returns the user to after sign-in; registered on the credentials item. Here: `http://localhost:5173/oauth-callback.html` (plus the production URL later).

**`oauth-callback.html`** — Static page in `public/` (Esri's standard callback page) that relays the OAuth response from the popup to the app's `IdentityManager` and closes the popup.

**PKCE (Proof Key for Code Exchange)** — Extension of the OAuth authorization-code flow for public clients (no secret). Default SDK `flowType: "auto"` uses authorization code + PKCE against ArcGIS Online.

**`OAuthInfo`** — SDK class configuring OAuth: `appId`, `popup: true`, `popupCallbackUrl: "oauth-callback.html"`, `portalUrl`.

**`IdentityManager`** — SDK component that registers OAuth infos, runs the sign-in flow, stores credentials, and attaches tokens to SDK requests.

**User authentication** — Sign-in flow where the app acts on behalf of the signed-in ArcGIS account and inherits that account's privileges/item access. v1 uses this (private app; each user signs in).

**App authentication** — Server-side OAuth client-credentials flow using Client ID + Client Secret to mint app tokens for public anonymous apps. Not used in v1; documented fallback.

**Service proxy / utility service proxy** — ArcGIS hosted proxy URL created on a registered app item with the `createProxies` REST operation (for example `https://utility.arcgis.com/sharing/appservices/<proxyId>/rest/services/...`). It stores and manages credentials, provides authentication for premium content, and can restrict usage by rate limit and allowed referrers. In this project it is created by `npm run proxy:create` and stored in `LANDSAT_LEVEL_2_PROXY_SERVICE_URL`; when set, the app runs in **proxy mode** with no visitor sign-in (ADR 0006).

**Token / access token** — OAuth credential attached to service requests; anonymous calls to the Landsat service fail with 499.

**Service error 498 / 499** — Invalid/expired token (498) and token required/missing (499) from ArcGIS REST services.
