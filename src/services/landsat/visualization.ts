import ImageryLayer from "@arcgis/core/layers/ImageryLayer.js";
import MosaicRule from "@arcgis/core/layers/support/MosaicRule.js";
import RasterFunction from "@arcgis/core/layers/support/RasterFunction.js";
import type { AnalysisFilters } from "../../types";
import { buildSceneWhere } from "./queryScenes";

/** Service raster function templates used for display only. */
export const NDVI_VISUALIZATION_TEMPLATE = "NDVI Colorized for Visualization";
export const LST_VISUALIZATION_TEMPLATE =
  "Surface Temperature Colorized (Celsius) for Visualization";

export const NDVI_VISUALIZATION_LAYER_ID = "landsat-ndvi-visualization";
export const LST_VISUALIZATION_LAYER_ID = "landsat-lst-visualization";

function createMosaicRule(filters: AnalysisFilters): MosaicRule {
  return new MosaicRule({ where: buildSceneWhere(filters) });
}

/**
 * Create the two Landsat display layers for the layer list. They use the
 * service raster function templates to color NDVI and surface temperature
 * (°C). Both layers start hidden so they load no tiles until the user turns
 * them on.
 */
export function createVisualizationLayers(
  serviceUrl: string,
  filters: AnalysisFilters,
): ImageryLayer[] {
  const where = buildSceneWhere(filters);
  const makeLayer = (id: string, title: string, template: string) =>
    new ImageryLayer({
      id,
      title,
      url: serviceUrl,
      visible: false,
      rasterFunction: new RasterFunction({ functionName: template }),
      mosaicRule: new MosaicRule({ where }),
    });

  return [
    makeLayer(
      NDVI_VISUALIZATION_LAYER_ID,
      "NDVI (visualization)",
      NDVI_VISUALIZATION_TEMPLATE,
    ),
    makeLayer(
      LST_VISUALIZATION_LAYER_ID,
      "Surface temperature (visualization)",
      LST_VISUALIZATION_TEMPLATE,
    ),
  ];
}

/** Apply the current chart filters to the visualization layers. */
export function updateVisualizationFilters(
  layers: ImageryLayer[],
  filters: AnalysisFilters,
): void {
  const mosaicRule = createMosaicRule(filters);
  for (const layer of layers) {
    layer.mosaicRule = mosaicRule.clone();
  }
}
