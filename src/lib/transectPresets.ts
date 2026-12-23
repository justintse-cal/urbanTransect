import type { LonLat } from "../types";

/**
 * A preset transect. Add new presets to TRANSECT_PRESETS below.
 * Coordinates use latitude and longitude in decimal degrees.
 */
export type TransectPreset = {
  name: string;
  start: { latitude: number; longitude: number };
  end: { latitude: number; longitude: number };
};

export const TRANSECT_PRESETS: TransectPreset[] = [
  {
    name: "Hong Kong International Airport",
    start: { latitude: 22.318089599883415, longitude: 113.91693039932902 },
    end: { latitude: 22.282930342290566, longitude: 113.95135824776807 },
  },
  {
    name: "Singapore",
    start: { latitude: 1.2816120536690072, longitude: 103.84885438876803 },
    end: { latitude: 1.3444708715293052, longitude: 103.8168043016918 },
  },
  {
    name: "Tokyo, Japan",
    start: { latitude: 35.678782935958225, longitude: 139.77554594208164 },
    end: { latitude: 35.697470152579335, longitude: 139.65227494647903 },
  },
  {
    name: "Paris, France",
    start: { latitude: 48.86007002492085, longitude: 2.3412462035821062 },
    end: { latitude: 48.853364703608605, longitude: 2.171563223714464 },
  },

  /*
   * TEMPLATE: copy this block into the list above and fill in the values.
   *
   * {
   *   name: "Place name",
   *   start: { latitude: 0, longitude: 0 },
   *   end: { latitude: 0, longitude: 0 },
   * },
   */
];

/** Convert a preset to the [longitude, latitude] path used by the app. */
export function presetToLonLatPath(preset: TransectPreset): LonLat[] {
  return [
    [preset.start.longitude, preset.start.latitude],
    [preset.end.longitude, preset.end.latitude],
  ];
}
