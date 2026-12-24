# Urban Transect — NDVI & Land Surface Temperature

![App screenshot](docs/hkg.png)

Urban Transect is a ArcGIS Maps SDK for JavaScript app for exploring NDVI and land surface temperature (LST) measured by Landsat along a transect anywhere in the world. The app uses Landsat 8/9 imagery and Sentinel-2 land cover from Esri Living Atlas.

Built with React, TypeScript, Vite, Calcite Design System, and the ArcGIS Maps SDK for JavaScript.

## Features

- **Map and drawing:** Search for a place, switch basemaps, and draw a multi-vertex transect. The total distance is shown along the line on the map. Double-click or press Enter to finish.
- **Layers:** Open the layer list to show or hide the Landsat imagery layer and the Sentinel-2 land-cover layer. Both are off by default. After a transect is drawn, the layer list also shows two display layers: **NDVI (visualization)** and **Surface temperature (visualization)**. These use the service raster function templates to color NDVI and surface temperature (°C). They follow the chart date, month, cloud-cover, and Tier 1 filters, and both are off by default. They are for display only; the chart analysis still uses the sampled bands.
- **Filters:** Pick a start date, end date, months, cloud-cover limit, and point spacing (30–300 m).
- **NDVI and LST charts:** Each chart shows a mean line and a shaded mean ± 1 SD band. The NDVI axis runs from -1 to 1. A **Smooth lines** checkbox is on by default and switches curve smoothing on or off. The LST axis fits the plotted values with slight padding above and below. Hover the chart to highlight the matching point on the map.
- **Land cover:** A Sentinel-2 10 m land-cover bar sits below the chart. It uses the latest yearly layer in the selected date range. A centered legend lists the classes along the transect.
- **Loading:** A spinner shows while sampling runs. The chart appears when the calculation is done.

## Preset transects

Pick a preset in the **Preset transect** list to load its line and reset the analysis filters to their defaults. Presets are defined in `src/lib/transectPresets.ts`. To add one, copy the template block in that file into `TRANSECT_PRESETS` and enter only the `name`, `start` and `end` latitude/longitude.

## Data

- **Landsat:** Collection 2 Level-2, Landsat 8 and 9, Tier 1, from the Esri Living Atlas `LandsatC2L2` image service.
- **Land cover:** Sentinel-2 10 m Land Cover from the Esri Living Atlas `Sentinel2_10m_LandCover` image service.
- **Basemaps:** Imagery Hybrid, Streets, Topographic, Light Gray Canvas, and Dark Gray Canvas from public ArcGIS Online services.

## Setup

You need Node.js 22 or newer and npm.

1. Install dependencies: `npm install`
2. Start the app: `npm run dev`
3. Open http://localhost:5173 in a browser.

The Landsat Level-2 image service is subscriber content. Visitors must sign in with an ArcGIS Online organization account or an ArcGIS Developer/Location Platform account that has access to Living Atlas subscriber content. The page shows the ArcGIS sign-in prompt, and the map and analysis use that sign-in.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the Vite dev server at http://localhost:5173 |
| `npm run build` | Type-check and build the site to `dist/` |
| `npm run preview` | Preview the production build |
| `npm run typecheck` | Run TypeScript checks |
| `npm test` | Run unit tests with Vitest |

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
