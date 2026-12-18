/// <reference types="vite/client" />
/// <reference types="@arcgis/map-components/types/react" />
/// <reference types="@esri/calcite-components/types/react" />

interface ImportMetaEnv {
  readonly VITE_ARCGIS_CLIENT_ID?: string;
  readonly LANDSAT_LEVEL_2_PROXY_SERVICE_URL?: string;
  readonly LANDSAT_LEVEL_2_ORIGINAL_SERVICE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
