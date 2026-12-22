# Urban Transect — NDVI & Land Surface Temperature

Urban Transect is a map-based app for Hong Kong. Draw a line on the map to see how greenness (NDVI) and land surface temperature (LST) change along it. The app uses Landsat 8/9 imagery and Sentinel-2 land cover from Esri Living Atlas.

Built with React, TypeScript, Vite, Calcite Design System, and the ArcGIS Maps SDK for JavaScript.

## Features

- **Map and drawing:** Search for a place, switch basemaps, and draw a multi-vertex transect. The total distance is shown along the line on the map. Double-click or press Enter to finish.
- **Layers:** Open the layer list to show or hide the Landsat imagery layer and the Sentinel-2 land-cover layer. Both are off by default.
- **Filters:** Pick a start date, end date, months, cloud-cover limit, and point spacing (30–300 m).
- **NDVI and LST charts:** Each chart shows a mean line and a shaded mean ± 1 SD band. The NDVI axis runs from -1 to 1. A **Smooth lines** checkbox is on by default and switches curve smoothing on or off. The LST axis stops at 50 °C. Hover the chart to highlight the matching point on the map.
- **Land cover:** A Sentinel-2 10 m land-cover bar sits below the chart. It uses the latest yearly layer in the selected date range. A centered legend lists the classes along the transect.
- **Loading:** A spinner shows while sampling runs. The chart appears when the calculation is done.

## Data

- **Landsat:** Collection 2 Level-2, Landsat 8 and 9, Tier 1, from the Esri Living Atlas `LandsatC2L2` image service.
- **Land cover:** Sentinel-2 10 m Land Cover from the Esri Living Atlas `Sentinel2_10m_LandCover` image service.
- **Basemaps:** Imagery Hybrid, Streets, Topographic, Light Gray Canvas, and Dark Gray Canvas from public ArcGIS Online services.

## Setup

You need Node.js 22 or newer and npm.

1. Install dependencies: `npm install`
2. Make sure `.env.local` contains the Landsat proxy URL:

   ```bash
   LANDSAT_LEVEL_2_PROXY_SERVICE_URL=<your ArcGIS hosted proxy URL>
   ```

3. Start the app: `npm run dev`
4. Open http://localhost:5173 in a browser.

The app loads Landsat data through the public ArcGIS hosted proxy, so visitors do not sign in.

## Landsat proxy

To create or update the proxy, run:

```bash
ARCGIS_TOKEN="<temporary ArcGIS user token>" npm run proxy:create
```

The script creates or reuses the proxy for the Landsat Level-2 image service and writes its URL to `.env.local` as `LANDSAT_LEVEL_2_PROXY_SERVICE_URL`. Restart `npm run dev` if it is already running. The token is never written to disk.

Optional script settings: `ARCGIS_APP_ITEM_ID`, `ARCGIS_PORTAL_URL`, `ARCGIS_PROXY_REFERRERS`, `ARCGIS_PROXY_HITS_PER_INTERVAL`, `ARCGIS_PROXY_INTERVAL_SECONDS`. Pass `-- --no-write-env` to skip editing `.env.local`.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the Vite dev server at http://localhost:5173 |
| `npm run build` | Type-check and build the site to `dist/` |
| `npm run preview` | Preview the production build |
| `npm run typecheck` | Run TypeScript checks |
| `npm test` | Run unit tests with Vitest |
| `npm run proxy:create` | Create the Landsat proxy and write it to `.env.local` |

## How the analysis works

1. Query Landsat 8/9 Tier 1 scenes that cross the transect, fall in the date range and selected months, and meet the cloud-cover limit.
2. Sample the transect at equal distances (default 30 m). Each scene is sampled at all points in one request.
3. Check Pixel QA and Surface Temperature QA, then calculate NDVI and LST for each valid pixel.
4. At each point, reduce valid values across scenes to a mean and a sample standard deviation (n − 1).
5. Show the latest yearly Sentinel-2 land-cover layer that falls in the date range at the same points.

The **About** button in the app lists the exact band formula and QA rules.

## Attribution

- Landsat imagery courtesy of USGS and NASA, accessed through Esri Living Atlas of the World.
- Sentinel-2 10 m Land Cover produced by Impact Observatory, Microsoft, and Esri.
- Basemaps and services © Esri.
