import Basemap from "@arcgis/core/Basemap.js";
import TileLayer from "@arcgis/core/layers/TileLayer.js";
import VectorTileLayer from "@arcgis/core/layers/VectorTileLayer.js";

export type BasemapId =
  | "imagery-hybrid"
  | "streets"
  | "topographic"
  | "light-gray"
  | "dark-gray";

export type BasemapOption = {
  id: BasemapId;
  title: string;
};

export const BASEMAP_OPTIONS: readonly BasemapOption[] = [
  { id: "imagery-hybrid", title: "Imagery Hybrid" },
  { id: "streets", title: "Streets" },
  { id: "topographic", title: "Topographic" },
  { id: "light-gray", title: "Light Gray Canvas" },
  { id: "dark-gray", title: "Dark Gray Canvas" },
];

export const DEFAULT_BASEMAP_ID: BasemapId = "imagery-hybrid";

const SERVICES_ROOT =
  "https://services.arcgisonline.com/ArcGIS/rest/services";
const HYBRID_REFERENCE_URL =
  "https://www.arcgis.com/sharing/rest/content/items/30d6b8271e1849cd9c3042060001f425/resources/styles/root.json";

function createImageryHybrid(): Basemap {
  return new Basemap({
    title: "Imagery Hybrid",
    baseLayers: [
      new TileLayer({
        url: `${SERVICES_ROOT}/World_Imagery/MapServer`,
        title: "World Imagery",
      }),
    ],
  });
}

/**
 * Imagery Hybrid labels, drawn as a regular map layer above the basemap and
 * below the data layers (basemap reference layers always draw above all
 * operational layers).
 */
export function createImageryHybridLabels(): VectorTileLayer {
  return new VectorTileLayer({
    url: HYBRID_REFERENCE_URL,
    title: "Imagery Hybrid labels",
    listMode: "hide",
  });
}

export function usesHybridLabels(id: BasemapId): boolean {
  return id === "imagery-hybrid";
}

function createStreets(): Basemap {
  return new Basemap({
    title: "Streets",
    baseLayers: [
      new TileLayer({
        url: `${SERVICES_ROOT}/World_Street_Map/MapServer`,
        title: "World Street Map",
      }),
    ],
  });
}

function createTopographic(): Basemap {
  return new Basemap({
    title: "Topographic",
    baseLayers: [
      new TileLayer({
        url: `${SERVICES_ROOT}/World_Topo_Map/MapServer`,
        title: "World Topographic Map",
      }),
    ],
  });
}

function createCanvasBasemap(
  title: string,
  baseService: string,
  referenceService: string,
): Basemap {
  return new Basemap({
    title,
    baseLayers: [
      new TileLayer({
        url: `${SERVICES_ROOT}/${baseService}/MapServer`,
        title: `${title} Base`,
      }),
    ],
    referenceLayers: [
      new TileLayer({
        url: `${SERVICES_ROOT}/${referenceService}/MapServer`,
        title: `${title} Reference`,
      }),
    ],
  });
}

/**
 * Create a fresh basemap instance for the selected id. All layers use public
 * ArcGIS Online services, so switching needs no API key.
 */
export function createBasemap(id: BasemapId): Basemap {
  switch (id) {
    case "streets":
      return createStreets();
    case "topographic":
      return createTopographic();
    case "light-gray":
      return createCanvasBasemap(
        "Light Gray Canvas",
        "Canvas/World_Light_Gray_Base",
        "Canvas/World_Light_Gray_Reference",
      );
    case "dark-gray":
      return createCanvasBasemap(
        "Dark Gray Canvas",
        "Canvas/World_Dark_Gray_Base",
        "Canvas/World_Dark_Gray_Reference",
      );
    case "imagery-hybrid":
    default:
      return createImageryHybrid();
  }
}
