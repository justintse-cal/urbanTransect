# Urban Transect — NDVI & Land Surface Temperature

Map-centric web app built with the ArcGIS Maps SDK for JavaScript. Draw a transect line, pick a date range and cloud-cover threshold, and see **NDVI** and **Land Surface Temperature (LST, °C)** along the line as a per-pixel temporal composite (mean and sample standard deviation across Landsat scenes) — shaded mean ± 1 SD bands with mean lines overlaid on one chart. A Sentinel-2 land-cover bar sits below the chart.

Data sources: [Landsat Level-2](https://www.arcgis.com/home/item.html?id=bd6b545b95654d91a0b7faf7b5e010f5) Living Atlas image service (`LandsatC2L2` ImageServer, subscriber content) and the public `Sentinel2_10m_LandCover` image service. Landsat access is either through an ArcGIS hosted service proxy created with `npm run proxy:create` (no visitor sign-in) or, when no proxy URL is configured, through OAuth 2.0 sign-in with an ArcGIS Location Platform account.

Design docs live in [docs/plan.md](docs/plan.md), [docs/glossary.md](docs/glossary.md) and [docs/adr/](docs/adr/).

## Features

- Calcite Design System UI, React 19 + TypeScript + Vite, `@arcgis/map-components` and `@arcgis/core`.
- **Proxy mode:** when `LANDSAT_LEVEL_2_PROXY_SERVICE_URL` is set, the imagery layer and all analysis requests use the ArcGIS hosted service proxy and visitors do not sign in.
- **Sign-in fallback:** without a proxy URL, OAuth 2.0 user authentication (PKCE popup) with an ArcGIS Location Platform OAuth credentials item — no client secret, no backend.
- Map centered on Hong Kong with Esri's **Imagery Hybrid** basemap (World Imagery with the vector Hybrid Reference Layer for boundaries, places, roads and labels; loaded from public ArcGIS Online services). A Basemap button below Layers opens a panel to switch between Imagery Hybrid, Streets, Topographic, Light Gray Canvas, and Dark Gray Canvas. All use public ArcGIS Online services.
- Semi-transparent title bar and bottom chart panel overlaying the map. The search bar shares the title row at the top right; zoom and layer buttons sit below it on the right. Narrow screens stack the search below the title.
- A chevron button in the chart panel header collapses and expands the panel body (chart, notices, and land-cover bar) while controls stay visible.
- Layer list toggled from the map toolbar, opening to the left of the buttons and listing the Landsat C2 L2 imagery layer (visibility **off** by default) and the drawn transect. Opening Layers closes Basemaps, and opening Basemaps closes Layers.
- Multi-vertex transect drawing: click to add vertices, double-click or Enter to finish, Esc to cancel; a new draw replaces the old transect.
- Controls in the bottom panel header: start/end date (defaults `2021-01-01` → `2026-01-01`), cloud cover % (default `20`), point spacing (30–300 m, default `30` m = Landsat resolution), Draw transect; debounced auto-rerun on change.
- Title bar sized to its content, with an information icon button next to the title that opens an About dialog with the detailed method: NDVI = (Band 5 NIR − Band 4 Red) / (Band 5 NIR + Band 4 Red), LST (°C) = Band 9 (Kelvin) − 273.15; Pixel QA = Band 8, ST QA = Band 10 (both fixed, not user configurable).
- Composite statistics: Landsat 8 + 9, Tier 1, scene `cloudcover` filter, per-pixel Pixel QA mask (Band 8: fill, dilated cloud, cirrus, cloud, cloud shadow rejected; snow and water kept) and Surface Temperature QA (Band 10 must be positive). Valid observations per point are reduced to a mean and sample standard deviation; scene counts are not displayed.
- Sampling performance: one request per scene with all transect points, 8 parallel scene requests by default, self-adjusting concurrency on rate-limit/server errors, an in-memory per-scene cache reused across date/cloud changes on the same points, and throttled partial chart updates while scenes finish. Timing details are logged in the browser console in development mode.
- Chart.js dual-axis overlay chart: distance along transect (km) with NDVI on the left (green) and LST °C on the right (orange), each with a mean line and a shaded mean ± 1 SD band. Each y-axis fits the full plotted band and line without clipping. Hovering shows mean ± SD in the tooltip and highlights the matching sample point on the map.
- Sentinel-2 10 m land-cover bar below the chart: uses the latest annual layer inside the selected date range, sampled at the same transect points as the chart. Blocks use the official service colors; the legend lists only classes present along the transect, and hovering the bar shows the class name and year. If no annual layer covers the date range, a short note appears.

## Prerequisites

- Node.js 22 LTS or newer (developed on Node 24) and npm.
- For **proxy mode**: an ArcGIS account that owns a **registered app** item (default item ID `a0d936228d784c89b0fcf00b20fae472`) and can sign in to create its hosted proxy.
- For **sign-in mode** (no proxy URL): an **ArcGIS Location Platform** account with an OAuth 2.0 credentials application item.

## Landsat service proxy setup (recommended)

The proxy is created with the ArcGIS REST API [`createProxies`](https://developers.arcgis.com/rest/users-groups-and-items/create-proxies/) operation by `scripts/create-proxy.mjs` (`npm run proxy:create`). It follows the [Esri reference app](https://github.com/Esri/imagery-explorer-apps) requirement of a service proxy pointing at the Landsat Level-2 ImageServer.

1. Get a **temporary ArcGIS user token** for the app item owner (or an organization administrator). The app item must have the `Registered App` type keyword. This must be a **user** access token, not an API key or an OAuth app token (`client_credentials`); those have no signed-in username and return only `appInfo` from `/community/self`, which `createProxies` cannot use. For a standard ArcGIS account (no MFA/social sign-in), generate one from your portal:

   ```bash
   curl -sS -X POST 'https://jtsedemo.maps.arcgis.com/sharing/rest/generateToken' \
     --data-urlencode 'username=<username>' \
     --data-urlencode 'password=<password>' \
     --data-urlencode 'client=referer' \
     --data-urlencode 'referer=https://jtsedemo.maps.arcgis.com' \
     --data-urlencode 'expiration=60' \
     --data-urlencode 'f=json'
   ```

   Copy the `token` value from the response.
2. Run the script from the repository root, passing the token only through the environment:

   ```bash
   ARCGIS_TOKEN="<temporary-user-token>" npm run proxy:create
   ```

   Defaults: app item `a0d936228d784c89b0fcf00b20fae472`, portal `https://jtsedemo.maps.arcgis.com` (override with `ARCGIS_PORTAL_URL`), source URL `https://landsat.imagery1.arcgis.com/arcgis/rest/services/LandsatC2L2/ImageServer`, allowed referrer `http://localhost:5173`, rate limit `1000` requests per `60` seconds (per service and for the proxy).
3. The script signs in with the token, checks the item is a registered app, reuses an existing proxy for the same source URL or calls `createProxies`, writes the returned proxy URL (for example `https://utility.arcgis.com/sharing/appservices/<proxyId>/rest/services/LandsatC2L2/ImageServer`) to `.env.local` as `LANDSAT_LEVEL_2_PROXY_SERVICE_URL`, and probes the proxy. Restart `npm run dev` if it was already running.

Environment overrides for the script: `ARCGIS_APP_ITEM_ID`, `ARCGIS_PORTAL_URL`, `ARCGIS_PROXY_REFERRERS` (comma-separated origins; replaces the default), `ARCGIS_PROXY_HITS_PER_INTERVAL`, `ARCGIS_PROXY_INTERVAL_SECONDS`, `LANDSAT_LEVEL_2_ORIGINAL_SERVICE_URL`. Pass `-- --no-write-env` to skip editing `.env.local`.

The token is never written to disk. The returned proxy URL is public by design and is protected only by its allowed referrers and rate limits. If the portal rejects the request (for example the item lacks `Registered App`, the token is expired, or the account/product cannot create hosted proxies), the script prints the ArcGIS error; the sign-in mode below still works without a proxy.

To allow another origin later (for example your GitHub Pages site), add it to the proxy's allowed referrers in the ArcGIS portal (app item **Settings → Limit Usage**, see [Limit usage of secure services](https://doc.arcgis.com/en/arcgis-online/manage-data/limit-usage-of-secure-services.htm)). Re-running `npm run proxy:create` reuses the existing proxy and does not change its settings.

## OAuth sign-in setup (only when no proxy URL is configured)

1. Sign in at https://location.arcgis.com, open **My portal → Content**, and open your OAuth 2.0 credentials (application) item.
2. Under **Settings → Application → Redirect URLs**, add the exact callback URL:
   - Local dev: `http://localhost:5173/oauth-callback.html`
   - GitHub Pages (later): `https://<github-username>.github.io/<repo-name>/oauth-callback.html`
3. Copy the **Client ID** (do **not** copy or embed the Client Secret anywhere in this app).

## Local setup

```bash
npm install
cp .env.example .env.local
# Recommended: create the service proxy and write its URL to .env.local
ARCGIS_TOKEN="<temporary-user-token>" npm run proxy:create
npm run dev
```

Open http://localhost:5173. With `LANDSAT_LEVEL_2_PROXY_SERVICE_URL` set, draw a transect right away; no sign-in is required. Without it, the app runs in sign-in mode: click **Sign in** and approve the popup with an entitled ArcGIS account (your Location Platform account, or an ArcGIS Online organization account with Living Atlas subscriber access).

Environment variables (see `.env.example`):

| Variable | Required | Description |
| --- | --- | --- |
| `LANDSAT_LEVEL_2_PROXY_SERVICE_URL` | No | Hosted proxy URL for the Landsat service. When set, the imagery layer and analysis requests use it and the sign-in gate is skipped. Written by `npm run proxy:create`. |
| `LANDSAT_LEVEL_2_ORIGINAL_SERVICE_URL` | No | Direct Landsat image service URL used when no proxy URL is set. Defaults to the Living Atlas LandsatC2L2 ImageServer. |
| `VITE_ARCGIS_CLIENT_ID` | Only in sign-in mode | OAuth 2.0 credentials Client ID. Public; never put the Client Secret here. |

Vite exposes variables prefixed `VITE_` and `LANDSAT_LEVEL_2_` to the browser bundle (`envPrefix` in `vite.config.ts`). Both Landsat URLs are public by design; never put a token or secret in any exposed variable.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Vite dev server at http://localhost:5173 |
| `npm run build` | Type-check and build the static site to `dist/` |
| `npm run preview` | Preview the production build |
| `npm run typecheck` | Run TypeScript checks only |
| `npm test` | Run unit tests (Vitest) for the pure analysis functions |
| `npm run proxy:create` | Create the ArcGIS hosted Landsat service proxy (needs `ARCGIS_TOKEN`) and write it to `.env.local` |

## Deploying to GitHub Pages

The Vite config uses `base: "./"`, so the built files in `dist/` work from a project subpath such as `https://<github-username>.github.io/<repo-name>/`.

1. Push this repository to GitHub (default branch `main`).
2. In the repository, open **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.
3. Add a workflow (e.g. `.github/workflows/deploy.yml`) that builds and deploys `dist/`:

   ```yaml
   name: Deploy to GitHub Pages

   on:
     push:
       branches: [main]
     workflow_dispatch:

   permissions:
     contents: read
     pages: write
     id-token: write

   concurrency:
     group: pages
     cancel-in-progress: true

   jobs:
     build:
       runs-on: ubuntu-latest
       steps:
         - uses: actions/checkout@v4
         - uses: actions/setup-node@v4
           with:
             node-version: 24
             cache: npm
         - run: npm ci
         - run: npm run build
           env:
             LANDSAT_LEVEL_2_PROXY_SERVICE_URL: ${{ vars.LANDSAT_LEVEL_2_PROXY_SERVICE_URL }}
             VITE_ARCGIS_CLIENT_ID: ${{ vars.VITE_ARCGIS_CLIENT_ID }}
         - uses: actions/configure-pages@v5
         - uses: actions/upload-pages-artifact@v3
           with:
             path: dist

     deploy:
       environment:
         name: github-pages
         url: ${{ steps.deployment.outputs.page_url }}
       runs-on: ubuntu-latest
       needs: build
       steps:
         - id: deployment
           uses: actions/deploy-pages@v4
   ```

4. Set the repository variable `LANDSAT_LEVEL_2_PROXY_SERVICE_URL` (Settings → Secrets and variables → Actions → Variables) to your proxy URL for proxy mode. For sign-in mode, leave it unset and set `VITE_ARCGIS_CLIENT_ID` to your Client ID instead.
5. In the ArcGIS portal, add the GitHub Pages origin to the proxy's allowed referrers (app item **Settings → Limit Usage**): `https://<github-username>.github.io`. In sign-in mode, add the callback URL `https://<github-username>.github.io/<repo-name>/oauth-callback.html` to the OAuth item's **Redirect URLs** instead.
6. Push to `main`; the workflow publishes `dist/`. With the proxy URL set at build time, visitors use the app without signing in; otherwise the app loads the sign-in popup flow. If you use a custom domain, allow `https://<your-domain>` in the proxy referrers or redirect URLs.

Vite inlines these environment variables at build time, so change the repository variables and re-run the workflow to switch modes. The proxy URL is public in the bundle; keep its rate limits set and its referrer allowlist restricted to your origins.

## How the analysis works (short version)

1. `GET {service}/query` selects Landsat 8/9 Tier 1 scenes intersecting the transect, within the date range, with `cloudcover <= threshold / 100`.
2. The transect is sampled at geodesic points: `N = min(400, max(30, ceil(length_m / spacing) + 1))` with equal spacing (default 30 m, selectable 30–300 m).
3. For each scene one `getSamples` request samples all points using a multipoint and a `LockRaster` mosaic rule (`objectid`).
4. Band values are parsed (10 bands: B1–B7, B8 Pixel QA, B9 ST in Kelvin, B10 ST QA), Pixel QA is checked (`(qa & 0b11111) === 0`), then NDVI `(B5 − B4)/(B5 + B4)` is derived from B4/B5 surface reflectance and LST `B9 − 273.15` is derived when B10 ST QA is positive. If the service returns raw DNs instead of scaled reflectance/Kelvin, the USGS scale/offset is applied automatically.
5. For each point and index, valid observations across scenes are reduced to a mean and sample standard deviation (n − 1). The chart plots the mean line and the mean ± 1 SD band on axes fitted to those values.
6. The Sentinel-2 land-cover service is queried separately for annual layers 2017–2025. The latest layer whose year is inside the selected date range is sampled at the same transect points in one `getSamples` request, using a LockRaster mosaic rule for that year's layer. Codes map to the official class names and colors.

See [docs/adr/0002-per-pixel-temporal-composite.md](docs/adr/0002-per-pixel-temporal-composite.md) and [docs/adr/0003-scene-selection-and-pixel-validity.md](docs/adr/0003-scene-selection-and-pixel-validity.md) for details and spike checks.

## Verification status

- Unit tests cover the pure functions (transect sampling, QA mask, band parsing/scaling, mean/SD statistics, fitted chart axes, scene where clause, land-cover year selection, codes, and sample alignment).
- `npm run proxy:create` has been exercised against a local mock of the ArcGIS REST endpoints (sign-in, item check, `proxies`, `createProxies`, proxy probe) for creation, reuse and `.env.local` update. It has not been run against the live ArcGIS portal here because that requires a temporary user token; check the proxy probe line printed on the first live run.
- Live sign-in, service access, anonymous proxy requests and band-value scaling are verified the first time the app is run with an entitled ArcGIS account (Phase 0 spike in `docs/plan.md`). If the portal rejects proxy creation or tokens, see ADR 0001 and ADR 0006 for fallback options.

## Attribution

- Landsat imagery courtesy of USGS and NASA, accessed through Esri Living Atlas of the World.
- Basemap and services © Esri.
