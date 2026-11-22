/**
 * Turning a pile of geotagged photos into an ordered set of stops. Pure; no I/O.
 *
 * Positions are lat/lon in degrees, times in epoch milliseconds (UTC),
 * distances in metres.
 */
import { haversine } from './geometry.js';

/** Anything with an optional position. */
export interface Located {
  lat: number | null;
  lon: number | null;
}

/** Anything with an optional capture time (epoch ms). */
export interface Timed {
  time: number | null | undefined;
}

/**
 * Where a point with the given time belongs in an ordered list: straight
 * after the last timed point that is not later than it. Untimed points
 * (manual waypoints, say) keep their place.
 */
export function insertIndexForTime(points: readonly Timed[], time: number): number {
  let lastEarlier = -1;
  let firstTimed = -1;
  points.forEach((p, i) => {
    if (p.time == null) return;
    if (firstTimed < 0) firstTimed = i;
    if (p.time <= time) lastEarlier = i;
  });
  if (lastEarlier >= 0) return lastEarlier + 1;
  if (firstTimed >= 0) return firstTimed;
  return points.length;
}

export interface StopPoint<Id> extends Located, Timed {
  id: Id;
}

export interface Stop<Id> {
  /** The id of the stop's first point. */
  key: Id;
  /** Mean position of the stop's points. */
  lat: number;
  lon: number;
  /** Earliest and latest point time, or null when none is timed. */
  arrive: number | null;
  depart: number | null;
  /** True when every point is a pass-through point (see `isThrough`). */
  through: boolean;
  pointIds: Id[];
}

export interface BuildStopsOptions<P> {
  /** Points within this many metres of a stop's first point join it. Default 20. */
  radius?: number;
  /**
   * Whether a point is only something the line passes through (a shaping
   * point) rather than somewhere visited. A stop made only of such points is
   * marked `through`. Default: no point is.
   */
  isThrough?: (point: P) => boolean;
}

/**
 * Merge consecutive points that sit within `radius` metres of each other
 * into one stop. Several photos taken at the same spot become a single stop
 * whose arrive/depart times span the photos. Points without a position are
 * skipped. Input order is kept, so pass points already in time order.
 */
export function buildStops<P extends StopPoint<unknown>>(
  points: readonly P[],
  { radius = 20, isThrough = () => false }: BuildStopsOptions<P> = {},
): Stop<P['id']>[] {
  const stops: Stop<P['id']>[] = [];
  let members: Array<P & { lat: number; lon: number }> | null = null;
  const flush = () => {
    if (!members) return;
    const times = members.filter((p) => p.time != null).map((p) => p.time as number);
    stops.push({
      key: members[0].id,
      lat: members.reduce((s, p) => s + p.lat, 0) / members.length,
      lon: members.reduce((s, p) => s + p.lon, 0) / members.length,
      arrive: times.length ? Math.min(...times) : null,
      depart: times.length ? Math.max(...times) : null,
      through: members.every((p) => isThrough(p)),
      pointIds: members.map((p) => p.id),
    });
  };
  for (const p of points) {
    if (p.lat == null || p.lon == null) continue;
    const located = p as P & { lat: number; lon: number };
    if (members && haversine([members[0].lat, members[0].lon], [located.lat, located.lon]) <= radius) {
      members.push(located);
    } else {
      flush();
      members = [located];
    }
  }
  flush();
  return stops;
}

/**
 * How many photos a route spanning `spanMs` may hold: never more than
 * `perHour` for each hour it covers, nor more than `max` in all. The two
 * ends are always allowed.
 */
export function photoBudget(spanMs: number, { perHour = 60, max = 100 }: { perHour?: number; max?: number } = {}): number {
  return Math.max(2, Math.min(max, Math.ceil((spanMs / 3600000) * perHour)));
}

export interface ThinnablePhoto {
  lat: number;
  lon: number;
  time: number;
  /** Never dropped. */
  fixed?: boolean;
}

/**
 * Choose which photos to keep when there are more than a route can use.
 *
 * `photos` may be in any order; the result is the indices to keep
 * (ascending), at most `budget` of them, more only if that many are `fixed`.
 * The first and last in time are always kept.
 *
 * A photo is worth what it adds: how far it lies from where its neighbours
 * in time would put it at that moment. Ten shots of one view seconds apart
 * add nothing; the first and last photo of a long lunch do, because without
 * them the rest would be spread along the road. The photo adding least goes
 * first, and its neighbours are then worth more. Among photos that add
 * equally little (a steady ride along a straight road) the one in the
 * shortest gap goes, so what is left stays evenly spread.
 */
export function thinPhotos(photos: readonly ThinnablePhoto[], budget: number): number[] {
  const order = photos.map((p, index) => ({ ...p, index })).sort((a, b) => a.time - b.time);
  const n = order.length;
  if (n <= budget) return photos.map((_, i) => i);
  const prev = order.map((_, i) => i - 1);
  const next = order.map((_, i) => (i + 1 < n ? i + 1 : -1));
  const at = (p: ThinnablePhoto): [number, number] => [p.lat, p.lon];
  const worth = (i: number): number => {
    if (order[i].fixed || prev[i] < 0 || next[i] < 0) return Infinity;
    const a = order[prev[i]];
    const b = order[next[i]];
    const f = b.time > a.time ? (order[i].time - a.time) / (b.time - a.time) : 0.5;
    const expected: [number, number] = [a.lat + (b.lat - a.lat) * f, a.lon + (b.lon - a.lon) * f];
    return haversine(expected, at(order[i])) + 0.05 * haversine(at(a), at(b));
  };
  const value: Array<number | null> = order.map((_, i) => worth(i));
  let kept = n;
  while (kept > budget) {
    let least = -1;
    for (let i = 0; i < n; i++) {
      const v = value[i];
      if (v !== null && v < Infinity && (least < 0 || v < (value[least] as number))) least = i;
    }
    if (least < 0) break; // only fixed photos and the two ends remain
    const a = prev[least];
    const b = next[least];
    next[a] = b;
    prev[b] = a;
    value[least] = null;
    value[a] = worth(a);
    value[b] = worth(b);
    kept--;
  }
  return order
    .filter((_, i) => value[i] !== null)
    .map((p) => p.index)
    .sort((x, y) => x - y);
}
