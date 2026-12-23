import { useEffect, useRef } from "react";
import Graphic from "@arcgis/core/Graphic.js";
import Point from "@arcgis/core/geometry/Point.js";
import Polyline from "@arcgis/core/geometry/Polyline.js";
import GraphicsLayer from "@arcgis/core/layers/GraphicsLayer.js";
import ImageryLayer from "@arcgis/core/layers/ImageryLayer.js";
import type VectorTileLayer from "@arcgis/core/layers/VectorTileLayer.js";
import SketchViewModel from "@arcgis/core/widgets/Sketch/SketchViewModel.js";
import type EsriMap from "@arcgis/core/Map.js";
import type EsriMapView from "@arcgis/core/views/MapView.js";
import "@arcgis/map-components/components/arcgis-map";
import { HONG_KONG_VIEW } from "../config";
import {
  createBasemap,
  createImageryHybridLabels,
  usesHybridLabels,
  type BasemapId,
} from "../lib/basemaps";
import { SENTINEL_LANDCOVER_SERVICE_URL } from "../services/landcover/sentinelLandcover";
import {
  formatDistanceMeters,
  haversineMeters,
  polylineMetrics,
  toLonLatPath,
} from "../lib/geo";
import type { AnalysisFilters, LonLat } from "../types";
import {
  createVisualizationLayers,
  updateVisualizationFilters,
} from "../services/landsat/visualization";

export type MapViewProps = {
  serviceUrl: string;
  /** Selected basemap. Changing it replaces the map basemap only. */
  basemapId: BasemapId;
  /** Increment to start a new polyline draw. */
  drawRequestId: number;
  /** Preset transect to show and fit on the map. */
  presetRequest: { id: number; vertices: LonLat[] } | null;
  /** Sample point currently hovered in the chart, highlighted on the map. */
  hoveredPoint: { lon: number; lat: number } | null;
  /** Applied filters when a transect exists; null removes the display layers. */
  visualizationFilters: AnalysisFilters | null;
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
  presetRequest,
  hoveredPoint,
  visualizationFilters,
  onReady,
  onTransectComplete,
  onDrawingChange,
}: MapViewProps) {
  const initializedRef = useRef(false);
  const mapElementRef = useRef<HTMLArcgisMapElement | null>(null);
  const sketchRef = useRef<SketchViewModel | null>(null);
  const layerRef = useRef<GraphicsLayer | null>(null);
  const distanceLayerRef = useRef<GraphicsLayer | null>(null);
  const distanceLabelRef = useRef<Graphic | null>(null);
  const lastTransectGraphicRef = useRef<Graphic | null>(null);
  const highlightLayerRef = useRef<GraphicsLayer | null>(null);
  const highlightGraphicRef = useRef<Graphic | null>(null);
  const hybridLabelsRef = useRef<VectorTileLayer | null>(null);
  const visualizationLayersRef = useRef<ImageryLayer[] | null>(null);
  const mapRef = useRef<EsriMap | null>(null);
  const viewRef = useRef<EsriMapView | null>(null);
  const basemapIdRef = useRef(basemapId);
  basemapIdRef.current = basemapId;
  const callbacksRef = useRef({ onReady, onTransectComplete, onDrawingChange });
  callbacksRef.current = { onReady, onTransectComplete, onDrawingChange };

  // Keep the Imagery Hybrid labels as the lowest operational layer so they
  // stay above the basemap and below the data layers.
  const syncHybridLabels = (map: EsriMap | null | undefined, id: BasemapId) => {
    if (!map) return;
    const current = hybridLabelsRef.current;
    if (usesHybridLabels(id)) {
      if (!current) {
        const layer = createImageryHybridLabels();
        hybridLabelsRef.current = layer;
        map.add(layer, 0);
      } else if (!map.layers.includes(current)) {
        map.add(current, 0);
      }
    } else if (current && map.layers.includes(current)) {
      map.remove(current);
    }
  };

  useEffect(() => {
    const element = mapElementRef.current;
    if (!element) return;
    const basemap = createBasemap(basemapId);
    if (element.map) {
      element.map.basemap = basemap;
      syncHybridLabels(element.map, basemapId);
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
    viewRef.current = view;
    mapRef.current = map;

    view.center = HONG_KONG_VIEW.center;
    view.zoom = HONG_KONG_VIEW.zoom;

    const imageryLayer = new ImageryLayer({
      url: serviceUrl,
      title: "Landsat C2 L2 imagery",
      visible: false,
    });
    const landCoverLayer = new ImageryLayer({
      url: SENTINEL_LANDCOVER_SERVICE_URL,
      title: "Sentinel-2 10 m land cover",
      visible: false,
    });
    const transectLayer = new GraphicsLayer({
      title: "Transect",
      visible: true,
    });
    const distanceLayer = new GraphicsLayer({
      title: "Transect distance",
      visible: true,
      listMode: "hide",
    });
    const highlightLayer = new GraphicsLayer({
      title: "Hovered sample point",
      visible: true,
    });
    map.addMany([
      imageryLayer,
      landCoverLayer,
      transectLayer,
      distanceLayer,
      highlightLayer,
    ]);
    syncHybridLabels(map, basemapIdRef.current);
    layerRef.current = transectLayer;
    distanceLayerRef.current = distanceLayer;
    highlightLayerRef.current = highlightLayer;

    const setDistanceLabel = (vertices: LonLat[]) => {
      const labelLayer = distanceLayerRef.current;
      if (!labelLayer) return;
      if (distanceLabelRef.current) {
        labelLayer.remove(distanceLabelRef.current);
        distanceLabelRef.current = null;
      }

      const { lengthM, midpoint } = polylineMetrics(vertices);
      if (!midpoint || lengthM <= 0) return;

      const label = new Graphic({
        geometry: new Point({ longitude: midpoint[0], latitude: midpoint[1] }),
        symbol: {
          type: "text",
          text: formatDistanceMeters(lengthM),
          color: "#0b3d91",
          haloColor: "#ffffff",
          haloSize: 2,
          font: { size: 12, weight: "bold", family: "sans-serif" },
          horizontalAlignment: "center",
          verticalAlignment: "bottom",
          yoffset: 10,
        },
      });
      labelLayer.add(label);
      distanceLabelRef.current = label;
    };

    const getGeometryVertices = (
      geometry: Polyline | null | undefined,
    ): LonLat[] => {
      if (!geometry) return [];
      const firstPath = geometry.paths?.[0];
      return toLonLatPath(
        firstPath as number[][] | undefined,
        geometry.spatialReference,
      );
    };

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

        // Combine the committed sketch vertices with the cursor while drawing
        // so the total distance label follows the line being drawn.
        const vertices = getGeometryVertices(
          createEvent.graphic?.geometry as Polyline | null | undefined,
        );
        const info = createEvent.toolEventInfo;
        if (info?.type === "cursor-update") {
          const [cursor] = toLonLatPath(
            [info.coordinates],
            view.spatialReference,
          );
          if (cursor) {
            const last = vertices[vertices.length - 1];
            if (!last || haversineMeters(last, cursor) > 0.01) {
              vertices.push(cursor);
            }
          }
        }
        setDistanceLabel(vertices);
        return;
      }

      callbacksRef.current.onDrawingChange(false);

      if (createEvent.state === "cancel") {
        setDistanceLabel(
          getGeometryVertices(
            lastTransectGraphicRef.current?.geometry as
              | Polyline
              | null
              | undefined,
          ),
        );
        return;
      }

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
      lastTransectGraphicRef.current = created;

      const polyline = created.geometry as Polyline;
      const vertices = getGeometryVertices(polyline);
      if (vertices.length >= 2) {
        setDistanceLabel(vertices);
        callbacksRef.current.onTransectComplete(vertices);
      } else {
        setDistanceLabel([]);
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
    const request = presetRequest;
    if (!request || request.vertices.length < 2) return;
    const layer = layerRef.current;
    const view = viewRef.current;
    if (!layer || !view) return;

    sketchRef.current?.cancel();

    for (const graphic of [...layer.graphics.toArray()]) {
      layer.remove(graphic);
    }
    distanceLabelRef.current = null;

    const vertices = request.vertices;
    const polyline = new Polyline({
      paths: [[...vertices]],
      spatialReference: { wkid: 4326 },
    });
    const graphic = new Graphic({
      geometry: polyline,
      symbol: {
        type: "simple-line",
        color: [0, 112, 255, 1],
        width: 3,
      },
    });
    layer.add(graphic);
    lastTransectGraphicRef.current = graphic;

    const labelLayer = distanceLayerRef.current;
    if (labelLayer) {
      if (distanceLabelRef.current) {
        labelLayer.remove(distanceLabelRef.current);
      }
      const { lengthM, midpoint } = polylineMetrics(vertices);
      if (midpoint && lengthM > 0) {
        const label = new Graphic({
          geometry: new Point({ longitude: midpoint[0], latitude: midpoint[1] }),
          symbol: {
            type: "text",
            text: formatDistanceMeters(lengthM),
            color: "#0b3d91",
            haloColor: "#ffffff",
            haloSize: 2,
            font: { size: 12, weight: "bold", family: "sans-serif" },
            horizontalAlignment: "center",
            verticalAlignment: "bottom",
            yoffset: 10,
          },
        });
        labelLayer.add(label);
        distanceLabelRef.current = label;
      }
    }

    void view.goTo(polyline, { animate: true }).catch(() => {});
  }, [presetRequest]);

  // Add the template display layers below the Landsat imagery layer when a
  // transect exists, and keep their scene filter in sync with the chart.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const existing = visualizationLayersRef.current;
    const removeExisting = () => {
      if (!existing) return;
      for (const layer of existing) {
        if (map.layers.includes(layer)) map.remove(layer);
      }
      visualizationLayersRef.current = null;
    };

    if (!visualizationFilters) {
      removeExisting();
      return;
    }

    if (existing && existing.every((layer) => map.layers.includes(layer))) {
      updateVisualizationFilters(existing, visualizationFilters);
      return;
    }

    removeExisting();
    const layers = createVisualizationLayers(serviceUrl, visualizationFilters);
    const labels = hybridLabelsRef.current;
    const baseIndex =
      labels && map.layers.includes(labels) ? map.layers.indexOf(labels) + 1 : 0;
    layers.forEach((layer, offset) => map.add(layer, baseIndex + offset));
    visualizationLayersRef.current = layers;
  }, [visualizationFilters, serviceUrl]);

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
