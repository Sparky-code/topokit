/**
 * A client for Valhalla routing servers: routes, map matching and elevation,
 * over OpenStreetMap data. By default it asks the public server run by FOSSGIS
 * (valhalla1.openstreetmap.de), which is shared and best-effort: light use only.
 * Point `baseUrl` at Stadia Maps (https://api.stadiamaps.com) or your own
 * server for more. They all take the same requests; Stadia's paths differ,
 * and the client uses them when the address is Stadia's.
 *
 * Only the geometry is asked for (`directions_type: "none"` unless you pass
 * another), and answers come back as [lat, lon] points. Nothing is cached:
 * what is worth remembering depends on the app.
 */

import { decodePolyline6 } from './formats.js';
import { createHttp, type ServiceOptions } from './http.js';

export { HttpError, isRefusal, isUnavailable } from './http.js';

/** A position given to a client: [lat, lon], readonly or not (geometry's LatLon is accepted). */
export type Position = readonly [lat: number, lon: number];
/** A position a client returns: a plain [lat, lon] pair. */
export type LatLon = [lat: number, lon: number];

export type ValhallaService = 'route' | 'match' | 'height';

/** Each service's path on a stock Valhalla server. */
export const VALHALLA_PATHS: Readonly<Record<ValhallaService, string>> = { route: '/route', match: '/trace_route', height: '/height' };
/** Each service's path at Stadia Maps (https://api.stadiamaps.com). */
export const STADIA_PATHS: Readonly<Record<ValhallaService, string>> = { route: '/route/v1', match: '/map_match/v1', height: '/elevation/v1' };

export interface ValhallaOptions extends ServiceOptions {
  /** Default https://valhalla1.openstreetmap.de. */
  baseUrl?: string;
  /**
   * The services' paths. Default: STADIA_PATHS when the address is at
   * stadiamaps.com, VALHALLA_PATHS otherwise. Give some or all to override.
   */
  paths?: Partial<Record<ValhallaService, string>>;
  /**
   * Stadia Maps key, sent as `api_key`. Not needed from a browser on a domain
   * registered with Stadia, nor for the public or your own server.
   */
  apiKey?: string | null;
  /** Points per elevation request; longer lines are split. Default 1500. */
  maxHeightPoints?: number;
  /** Request timeout in ms. Default 25000. */
  timeoutMs?: number;
}

/** A location in a route request. Any other Valhalla location option may be added. */
export interface ValhallaLocation {
  lat: number;
  lon: number;
  /**
   * break (the default): a stop, where the route may turn back.
   * break_through: a stop the route carries on through without turning back.
   * through / via: shaping points that do not split the route into legs.
   */
  type?: 'break' | 'through' | 'via' | 'break_through';
  /** Metres around the point in which to look for a road. */
  radius?: number;
  [option: string]: unknown;
}

/** Request options: `costing` and any other Valhalla request option. */
export interface CostingOptions {
  /** pedestrian, bicycle, auto, … */
  costing: string;
  costing_options?: Record<string, unknown>;
  [option: string]: unknown;
}

export interface Trip {
  /** One line per leg (between consecutive break locations). */
  legs: LatLon[][];
  /** All legs joined, without repeated points where they meet. */
  path: LatLon[];
}

export interface ValhallaClient {
  /** The route through `locations`, given as [lat, lon] or as Valhalla locations. */
  route(locations: ReadonlyArray<Position | ValhallaLocation>, options: CostingOptions): Promise<Trip>;
  /**
   * Snap a recorded or drawn line onto the network (Valhalla's trace_route).
   * `shape_match` defaults to "map_snap".
   */
  match(points: ReadonlyArray<Position>, options: CostingOptions): Promise<Trip>;
  /** Height in metres for each point (null where the server has none). */
  height(points: ReadonlyArray<Position>): Promise<Array<number | null>>;
}

const isStadia = (base: string) => /(^|\.)stadiamaps\.com$/.test(new URL(base).hostname);

const located = (p: Position | ValhallaLocation): ValhallaLocation =>
  Array.isArray(p) ? { lat: p[0], lon: p[1] } : (p as ValhallaLocation);

function tripOf(data: unknown): Trip {
  const raw = (data as { trip?: { legs?: Array<{ shape?: unknown }> } }).trip?.legs;
  if (!Array.isArray(raw) || raw.some((leg) => typeof leg?.shape !== 'string')) throw new Error('Unexpected Valhalla response');
  const legs = raw.map((leg) => decodePolyline6(leg.shape as string));
  const path: LatLon[] = [];
  for (const leg of legs) {
    for (const c of leg) {
      const last = path[path.length - 1];
      if (!last || last[0] !== c[0] || last[1] !== c[1]) path.push(c);
    }
  }
  return { legs, path };
}

export function createValhallaClient(options: ValhallaOptions = {}): ValhallaClient {
  const baseUrl = (options.baseUrl || 'https://valhalla1.openstreetmap.de').replace(/\/$/, '');
  const paths = { ...(isStadia(baseUrl) ? STADIA_PATHS : VALHALLA_PATHS), ...options.paths };
  const maxHeightPoints = Math.max(1, options.maxHeightPoints ?? 1500);
  const http = createHttp(options, 25000);

  const post = (service: ValhallaService, body: Record<string, unknown>) =>
    http.post(`${baseUrl}${paths[service]}`, body, `Valhalla ${service}`);

  return {
    async route(locations, { directions_type = 'none', ...rest }) {
      const trip = tripOf(await post('route', { ...rest, directions_type, locations: locations.map(located) }));
      if (trip.legs.some((leg) => leg.length < 2)) throw new Error('Unexpected Valhalla response');
      return trip;
    },

    async match(points, { directions_type = 'none', shape_match = 'map_snap', ...rest }) {
      const trip = tripOf(
        await post('match', { ...rest, directions_type, shape_match, shape: points.map(([lat, lon]) => ({ lat, lon })) }),
      );
      if (trip.path.length < 2) throw new Error('No matching path');
      return trip;
    },

    async height(points) {
      const heights: Array<number | null> = [];
      for (let i = 0; i < points.length; i += maxHeightPoints) {
        const chunk = points.slice(i, i + maxHeightPoints);
        const data = await post('height', { range: false, shape: chunk.map(([lat, lon]) => ({ lat, lon })) });
        const got = (data as { height?: unknown }).height;
        if (!Array.isArray(got) || got.length !== chunk.length) throw new Error('Unexpected Valhalla response');
        heights.push(...got.map((h) => (typeof h === 'number' && Number.isFinite(h) ? h : null)));
      }
      return heights;
    },
  };
}
