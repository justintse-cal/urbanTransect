import { useEffect, useRef } from "react";
import Graphic from "@arcgis/core/Graphic.js";
import Point from "@arcgis/core/geometry/Point.js";
import GraphicsLayer from "@arcgis/core/layers/GraphicsLayer.js";
import ImageryLayer from "@arcgis/core/layers/ImageryLayer.js";
import SketchViewModel from "@arcgis/core/widgets/Sketch/SketchViewModel.js";
import type Polyline from "@arcgis/core/geometry/Polyline.js";
import type EsriMap from "@arcgis/core/Map.js";
import type EsriMapView from "@arcgis/core/views/MapView.js";
import "@arcgis/map-components/components/arcgis-map";
import { HONG_KONG_VIEW } from "../config";
import { createBasemap, type BasemapId } from "../lib/basemaps";
import { toLonLatPath } from "../lib/geo";
import type { LonLat } from "../types";

export type MapViewProps = {
  serviceUrl: string;
  /** Selected basemap. Changing it replaces the map basemap only. */
  basemapId: BasemapId;
  /** Increment to start a new polyline draw. */
  drawRequestId: number;
  /** Sample point currently hovered in the chart, highlighted on the map. */
  hoveredPoint: { lon: number; lat: number } | null;
  onReady: () => void;
  onTransectComplete: (vertices: LonLat[]) => void;
  onDrawingChange: (drawing: boolean) => void;
};

/**
 * Map component with the Hong Kong default view, a selectable basemap,
 * the hidden-by-default Landsat imagery layer, the Transect graphics layer
 * and polyline SketchViewModel.
 */
export function MapView({
  serviceUrl,
  basemapId,
  drawRequestId,
  hoveredPoint,
  onReady,
  onTransectComplete,
  onDrawingChange,
}: MapViewProps) {
  const initializedRef = useRef(false);
  const mapElementRef = useRef<HTMLArcgisMapElement | null>(null);
  const sketchRef = useRef<SketchViewModel | null>(null);
  const layerRef = useRef<GraphicsLayer | null>(null);
  const highlightLayerRef = useRef<GraphicsLayer | null>(null);
  const highlightGraphicRef = useRef<Graphic | null>(null);
  const callbacksRef = useRef({ onReady, onTransectComplete, onDrawingChange });
  callbacksRef.current = { onReady, onTransectComplete, onDrawingChange };

  useEffect(() => {
    const element = mapElementRef.current;
    if (!element) return;
    const basemap = createBasemap(basemapId);
    if (element.map) {
      element.map.basemap = basemap;
    } else {
      element.basemap = basemap;
    }
  }, [basemapId]);

  const handleViewReady = (event: CustomEvent) => {
    if (initializedRef.current) return;
    const element = event.target as HTMLArcgisMapElement;
    const view = element.view as EsriMapView | null | undefined;
    const map = element.map as EsriMap | null | undefined;
    if (!view || !map) return;

    initializedRef.current = true;

    view.center = HONG_KONG_VIEW.center;
    view.zoom = HONG_KONG_VIEW.zoom;

    const imageryLayer = new ImageryLayer({
      url: serviceUrl,
      title: "Landsat C2 L2 imagery",
      visible: false,
    });
    const transectLayer = new GraphicsLayer({
      title: "Transect",
      visible: true,
    });
    const highlightLayer = new GraphicsLayer({
      title: "Hovered sample point",
      visible: true,
    });
    map.addMany([imageryLayer, transectLayer, highlightLayer]);
    layerRef.current = transectLayer;
    highlightLayerRef.current = highlightLayer;

    const sketchVM = new SketchViewModel({
      view,
      layer: transectLayer,
      updateOnGraphicClick: false,
      polylineSymbol: {
        type: "simple-line",
        color: [0, 112, 255, 1],
        width: 3,
      },
    });
    sketchRef.current = sketchVM;

    sketchVM.on("create", (createEvent) => {
      if (createEvent.state === "start" || createEvent.state === "active") {
        callbacksRef.current.onDrawingChange(true);
        return;
      }

      callbacksRef.current.onDrawingChange(false);

      if (createEvent.state !== "complete" || !createEvent.graphic?.geometry) {
        return;
      }

      const created = createEvent.graphic;
      const graphics = transectLayer.graphics;
      for (const graphic of [...graphics.toArray()]) {
        if (graphic !== created) {
          graphics.remove(graphic);
        }
      }

      const polyline = created.geometry as Polyline;
      const firstPath = polyline.paths?.[0];
      const vertices = toLonLatPath(
        firstPath as number[][] | undefined,
        polyline.spatialReference,
      );
      if (vertices.length >= 2) {
        callbacksRef.current.onTransectComplete(vertices);
      }
    });

    callbacksRef.current.onReady();
  };

  useEffect(() => {
    const layer = highlightLayerRef.current;
    if (!layer) return;
    if (highlightGraphicRef.current) {
      layer.remove(highlightGraphicRef.current);
      highlightGraphicRef.current = null;
    }
    if (!hoveredPoint) return;

    const graphic = new Graphic({
      geometry: new Point({
        longitude: hoveredPoint.lon,
        latitude: hoveredPoint.lat,
      }),
      symbol: {
        type: "simple-marker",
        style: "circle",
        size: 15,
        color: [255, 255, 255, 1],
        outline: {
          color: [0, 112, 255, 1],
          width: 3.5,
        },
      },
    });
    layer.add(graphic);
    highlightGraphicRef.current = graphic;
  }, [hoveredPoint]);

  useEffect(() => {
    if (drawRequestId <= 0) return;
    const sketch = sketchRef.current;
    if (!sketch) return;

    callbacksRef.current.onDrawingChange(true);
    void sketch.create("polyline").catch(() => {
      callbacksRef.current.onDrawingChange(false);
    });
  }, [drawRequestId]);

  return (
    <arcgis-map
      id="map"
      ref={mapElementRef}
      className="map-element"
      onarcgisViewReadyChange={handleViewReady}
    />
  );
}
