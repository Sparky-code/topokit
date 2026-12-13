/**
 * Paths between stops: travel modes as Valhalla request options, and
 * `routeStops`, which turns a list of stops into one routed path per leg.
 *
 * It asks for as many legs at once as the server allows, narrows down when a
 * request fails (one stop with no road near it fails a whole request), and
 * draws a leg the router cannot solve as a straight line marked `failed`.
 * Routed sections are cached, in memory or anywhere else (a database), so
 * moving one stop asks only for the legs it changed.
 */

import { HttpError, isRefusal, isUnavailable } from './http.js';
import type { CostingOptions, LatLon, Position, Trip, ValhallaLocation } from './valhalla.js';

export type { CostingOptions } from './valhalla.js';

/**
 * How someone travels. Apps map their own names onto these (a "Trail Run"
 * sport onto `trail`, a CYCLING mode onto `road-ride`, and so on).
 */
export type TravelMode = 'walk' | 'run' | 'hike' | 'trail' | 'ride' | 'road-ride' | 'mountain-ride' | 'drive';

const PEDESTRIAN = { costing: 'pedestrian' };
// Valhalla keeps walkers off paths rated harder than this (SAC scale 1-6); 6 allows all hiking trails.
const TRAILS = { costing: 'pedestrian', costing_options: { pedestrian: { max_hiking_difficulty: 6 } } };

export const TRAVEL_MODES: Readonly<Record<TravelMode, CostingOptions>> = {
  walk: PEDESTRIAN,
  run: PEDESTRIAN,
  hike: TRAILS,
  trail: TRAILS,
  ride: { costing: 'bicycle' },
  'road-ride': { costing: 'bicycle', costing_options: { bicycle: { bicycle_type: 'Road' } } },
  'mountain-ride': { costing: 'bicycle', costing_options: { bicycle: { bicycle_type: 'Mountain' } } },
  drive: { costing: 'auto' },
};

/** Valhalla request options for a travel mode (a copy, safe to extend). */
export const costingFor = (mode: TravelMode): CostingOptions => structuredClone(TRAVEL_MODES[mode]) as CostingOptions;

/** Anything that routes: a Valhalla client, or the routing of `createGeoServices`. */
export interface Router {
  route(locations: ReadonlyArray<Position | ValhallaLocation>, options: CostingOptions): Promise<Trip>;
}

export interface Leg {
  /** The path, [lat, lon] points from one stop to the next. */
  coords: LatLon[];
  /** Drawn as a straight line: asked for (`straight`), or `failed`. */
  straight: boolean;
  /** The router could not find a path, so the leg is a straight line. */
  failed: boolean;
  /** Why it failed. */
  error?: string;
  /**
   * It failed because the server refused or could not be reached, not
   * because there is no path: worth asking again later. Never cached.
   */
  retry?: boolean;
  /** Not asked for this time, being over the `budget`: drawn straight until a later call routes it. Never cached. */
  pending?: boolean;
}

/** Somewhere to keep routed sections. A Map will do; so will a table, through async get and set. */
export interface LegCache {
  get(key: string): Leg[] | undefined | null | Promise<Leg[] | undefined | null>;
  set(key: string, legs: Leg[]): unknown;
}

export interface RouteStopsOptions {
  /** Travel mode, or Valhalla request options. */
  mode: TravelMode | CostingOptions;
  /** straight[i] draws leg i (from stop i to i + 1) as a straight line without asking. */
  straight?: ReadonlyArray<boolean>;
  /**
   * through[i] makes stop i a shaping point: the route passes through it
   * without turning back. Legs joined by shaping points are routed (and
   * cached) together.
   */
  through?: ReadonlyArray<boolean>;
  /** Most stops in one request. Default 10, what the public server accepts. */
  maxStops?: number;
  /** Pause before each request after the first, in ms. Use about 1100 on a shared public server; default 0. */
  spacingMs?: number;
  /**
   * When a leg's stop has no road at it, ask again looking this many metres
   * around before giving up. Default 200; 0 to skip.
   */
  wideSearchM?: number;
  /**
   * Most legs to ask the server for in this call; cached legs do not count.
   * The rest come back straight with `pending: true`, for a later call (a
   * background job that runs a little at a time).
   */
  budget?: number;
  /** Routed sections, kept between calls. */
  cache?: LegCache;
  /**
   * The cache key for a section. Default: the request options and the
   * section's stops, rounded to about 10 cm, with their shaping flags.
   */
  cacheKey?: (section: { points: LatLon[]; through: boolean[]; costing: CostingOptions }) => string;
  /**
   * Also cache legs the router said cannot be routed, so they are not asked
   * for again. Failures from a server that was down or refused are never cached.
   */
  rememberFailures?: boolean;
  /** Injected for tests. */
  sleep?: (ms: number) => Promise<void>;
}

interface Section {
  first: number;
  last: number;
}

/** A failure that says the leg cannot be routed, rather than that the server could not answer. */
const isFinal = (err: unknown) => err instanceof HttpError && err.status >= 400 && err.status < 500 && !isRefusal(err) && !isUnavailable(err);

const keyPoint = ([lat, lon]: Position) => `${lat.toFixed(6)},${lon.toFixed(6)}`;
const defaultKey = ({ points, through, costing }: { points: LatLon[]; through: boolean[]; costing: CostingOptions }) =>
  `${JSON.stringify(costing)}|${points.map((p, i) => (through[i] ? `~${keyPoint(p)}` : keyPoint(p))).join('|')}`;

/**
 * One path per leg between consecutive `points`. Never rejects: a leg that
 * cannot be routed comes back straight with `failed: true`, and with
 * `retry: true` too when the server refused or could not be reached.
 */
export async function routeStops(router: Router, points: ReadonlyArray<Position>, options: RouteStopsOptions): Promise<Leg[]> {
  const costing = typeof options.mode === 'string' ? costingFor(options.mode) : options.mode;
  const { straight = [], through = [], cache, rememberFailures = false } = options;
  const maxLegs = Math.max(1, (options.maxStops ?? 10) - 1);
  const wideSearchM = options.wideSearchM ?? 200;
  const spacingMs = options.spacingMs ?? 0;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const keyOf = options.cacheKey ?? defaultKey;

  const count = points.length - 1;
  const out: Array<Leg | null> = new Array(Math.max(0, count)).fill(null);
  const line = (i: number): LatLon[] => [[points[i][0], points[i][1]], [points[i + 1][0], points[i + 1][1]]];
  let requests = 0;

  const ask = async (first: number, last: number, useThrough: boolean, radius = 0) => {
    if (requests++ && spacingMs) await sleep(spacingMs);
    const stops = points.slice(first, last + 2);
    const locations: ValhallaLocation[] = stops.map(([lat, lon], k) => ({
      lat,
      lon,
      // break: a real stop, where the route may turn back.
      // break_through: a shaping point, which the route carries on through.
      type: useThrough && through[first + k] && k > 0 && k < stops.length - 1 ? 'break_through' : 'break',
      ...(radius ? { radius } : {}),
    }));
    const { legs } = await router.route(locations, costing);
    if (legs.length !== stops.length - 1) throw new Error('Unexpected number of legs');
    return legs;
  };

  // A section is a run of legs joined by shaping points: what happens inside
  // one cannot change another, so each is cached on its own.
  const sections: Section[] = [];
  for (let i = 0; i < count; i++) {
    if (straight[i]) {
      out[i] = { coords: line(i), straight: true, failed: false };
      continue;
    }
    const prev = sections[sections.length - 1];
    if (prev && prev.last === i - 1 && through[i] && prev.last - prev.first + 1 < maxLegs) prev.last = i;
    else sections.push({ first: i, last: i });
  }

  const sectionKey = (s: Section) =>
    keyOf({
      points: points.slice(s.first, s.last + 2).map((p) => [p[0], p[1]]),
      through: Array.from({ length: s.last - s.first + 2 }, (_, k) => Boolean(through[s.first + k])),
      costing,
    });
  const store = async (s: Section, legs: Leg[]) => {
    legs.forEach((leg, k) => (out[s.first + k] = leg));
    const worthKeeping = legs.every((l) => !l.failed || (rememberFailures && !l.retry));
    if (cache && worthKeeping) await cache.set(sectionKey(s), legs);
  };
  const routed = (coords: LatLon[]): Leg => ({ coords, straight: false, failed: false });
  const failedLeg = (i: number, err: unknown): Leg => ({
    coords: line(i),
    straight: true,
    failed: true,
    error: err instanceof Error ? err.message : String(err),
    ...(isFinal(err) ? {} : { retry: true }),
  });

  // One leg on its own, as plain stops; a stop with no road right at it gets
  // a wider search before the leg is given up and drawn straight.
  const single = async (i: number): Promise<Leg> => {
    try {
      return routed((await ask(i, i, false))[0]);
    } catch (err) {
      if (!isFinal(err) || wideSearchM <= 0) return failedLeg(i, err);
      try {
        return routed((await ask(i, i, false, wideSearchM))[0]);
      } catch {
        return failedLeg(i, err);
      }
    }
  };

  const pending: Section[] = [];
  let budget = options.budget ?? Infinity;
  for (const s of sections) {
    const cached = cache ? await cache.get(sectionKey(s)) : null;
    const size = s.last - s.first + 1;
    if (cached && cached.length === size) cached.forEach((leg, k) => (out[s.first + k] = leg));
    else if (size <= budget) {
      pending.push(s);
      budget -= size;
    } else {
      for (let i = s.first; i <= s.last; i++) out[i] = { coords: line(i), straight: true, failed: false, pending: true };
    }
  }

  // Neighbouring sections still to route share a request.
  const groups: Section[][] = [];
  for (const s of pending) {
    const group = groups[groups.length - 1];
    const prev = group?.[group.length - 1];
    if (prev && prev.last === s.first - 1 && s.last - group[0].first < maxLegs) group.push(s);
    else groups.push([s]);
  }

  for (const group of groups) {
    const first = group[0].first;
    try {
      const legs = await ask(first, group[group.length - 1].last, true);
      for (const s of group) await store(s, legs.slice(s.first - first, s.last - first + 1).map(routed));
      continue;
    } catch (err) {
      // The server is down or refuses: asking leg by leg would only repeat that.
      if (isRefusal(err) || isUnavailable(err)) {
        for (const s of group) for (let i = s.first; i <= s.last; i++) out[i] = failedLeg(i, err);
        continue;
      }
      // One unroutable stop fails the whole request: narrow it down.
    }
    for (const s of group) {
      if (group.length > 1) {
        try {
          await store(s, (await ask(s.first, s.last, true)).map(routed));
          continue;
        } catch {
          // leg by leg below
        }
      }
      // Leg by leg, as plain stops: a shaping point may sit where there is
      // no way onward, and turning back there is the only route.
      const legs: Leg[] = [];
      for (let i = s.first; i <= s.last; i++) legs.push(await single(i));
      await store(s, legs);
    }
  }
  return out as Leg[];
}
