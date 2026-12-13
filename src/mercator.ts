/**
 * Web Mercator, the projection of web maps (Leaflet, MapLibre, every tile
 * server): positions to map pixels and back, and the camera that fits a box
 * in a frame. Positions are [lat, lon] as everywhere in topokit; MapLibre's
 * own order is [lon, lat], which `fitCamera` also returns as `lngLat`.
 */

import type { LatLon } from './geometry.js';

/** Web Mercator stops here: beyond it the map would be infinitely tall. */
export const MAX_LATITUDE = 85.0511287798066;
/** The equator's length in metres. */
export const EQUATOR_M = 40075016.686;
/** Leaflet and raster tiles: 256 px across the world at zoom 0. */
export const RASTER_WORLD_SIZE = 256;
/** MapLibre and vector tiles: 512 px across the world at zoom 0. */
export const VECTOR_WORLD_SIZE = 512;

/** A box in GeoJSON order, as `bbox` returns it. */
export type Bounds = readonly [west: number, south: number, east: number, north: number];

/** A position on the unit square: x from 0 (180° W) to 1 (180° E), y from 0 (north edge) to 1 (south edge). */
export function toMercator([lat, lon]: LatLon): [x: number, y: number] {
  const s = Math.sin((Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat)) * Math.PI) / 180);
  return [(lon + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
}

export function fromMercator([x, y]: readonly [number, number]): [lat: number, lon: number] {
  return [(Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI, x * 360 - 180];
}

/** A position in world pixels at a zoom level (the whole world is `worldSize` × 2^zoom pixels). */
export function toWorld(position: LatLon, zoom: number, worldSize = VECTOR_WORLD_SIZE): [x: number, y: number] {
  const size = worldSize * 2 ** zoom;
  const [x, y] = toMercator(position);
  return [x * size, y * size];
}

export function fromWorld([x, y]: readonly [number, number], zoom: number, worldSize = VECTOR_WORLD_SIZE): [lat: number, lon: number] {
  const size = worldSize * 2 ** zoom;
  return fromMercator([x / size, y / size]);
}

/** Ground metres per pixel at a latitude and zoom level. */
export const metresPerPixel = (lat: number, zoom: number, worldSize = VECTOR_WORLD_SIZE): number =>
  (EQUATOR_M * Math.cos((lat * Math.PI) / 180)) / (worldSize * 2 ** zoom);

export interface Camera {
  /** [lat, lon] */
  center: [lat: number, lon: number];
  /** The same, as MapLibre wants it: [lon, lat]. */
  lngLat: [lon: number, lat: number];
  zoom: number;
}

export interface FitOptions {
  /** Pixels kept clear on every side. Default 0. */
  padding?: number;
  /** Zoom in no further than this (a single point would otherwise fill the frame). Default 22. */
  maxZoom?: number;
  /** Default 512 (MapLibre); 256 for Leaflet. */
  worldSize?: number;
}

/**
 * The camera that shows all of `bounds` in a `width` × `height` frame. The
 * scale is the same both ways: a frame of another shape shows more around
 * the box rather than squeezing it.
 */
export function fitCamera(bounds: Bounds, width: number, height: number, { padding = 0, maxZoom = 22, worldSize = VECTOR_WORLD_SIZE }: FitOptions = {}): Camera {
  const [west, south, east, north] = bounds;
  const [x0, y0] = toWorld([north, west], 0, worldSize);
  const [x1, y1] = toWorld([south, east], 0, worldSize);
  const zoomX = x1 > x0 ? Math.log2(Math.max(1, width - 2 * padding) / (x1 - x0)) : Infinity;
  const zoomY = y1 > y0 ? Math.log2(Math.max(1, height - 2 * padding) / (y1 - y0)) : Infinity;
  const zoom = Math.max(0, Math.min(zoomX, zoomY, maxZoom));
  const center = fromWorld([(x0 + x1) / 2, (y0 + y1) / 2], 0, worldSize);
  return { center, lngLat: [center[1], center[0]], zoom };
}

/** The camera moved by (dx, dy) pixels at its own zoom: the view of a neighbouring piece of a bigger picture. */
export function panCamera(camera: Pick<Camera, 'center' | 'zoom'>, dx: number, dy: number, worldSize = VECTOR_WORLD_SIZE): Camera {
  const [cx, cy] = toWorld(camera.center, camera.zoom, worldSize);
  const center = fromWorld([cx + dx, cy + dy], camera.zoom, worldSize);
  return { center, lngLat: [center[1], center[0]], zoom: camera.zoom };
}
