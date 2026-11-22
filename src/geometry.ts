/**
 * Geometry on the sphere for small-to-medium distances. Pure; no I/O.
 *
 * Conventions: positions are [lat, lon] in degrees, distances in metres.
 * (Note GeoJSON uses [lon, lat]; `bbox` follows GeoJSON's bbox order.)
 */

/** A position as [latitude, longitude] in degrees. */
export type LatLon = readonly [lat: number, lon: number];

/** Mean Earth radius in metres (IUGG). */
export const EARTH_RADIUS = 6371008.8;

const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Metres per degree, used for local flat-earth projections. */
const M_PER_DEG_LAT = 110540;
const M_PER_DEG_LON_AT_EQUATOR = 111320;

/** Great-circle distance between two positions, in metres. */
export function haversine(a: LatLon, b: LatLon): number {
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Cumulative distance at each vertex of a path (first entry is 0). */
export function cumulative(coords: readonly LatLon[]): number[] {
  const out = new Array<number>(coords.length).fill(0);
  for (let i = 1; i < coords.length; i++) out[i] = out[i - 1] + haversine(coords[i - 1], coords[i]);
  return out;
}

/** Total length of a path in metres. */
export function pathLength(coords: readonly LatLon[]): number {
  let d = 0;
  for (let i = 1; i < coords.length; i++) d += haversine(coords[i - 1], coords[i]);
  return d;
}

export interface NearestOnPath {
  /** Distance from the point to the path, in metres. */
  distance: number;
  /** The nearest position on the path. */
  point: [number, number];
  /** Distance along the path from its start to `point`, in metres. */
  along: number;
}

/**
 * The nearest place on a path to a point. Uses a local flat projection
 * around the point, which is accurate for paths up to a few hundred km.
 */
export function nearestOnPath(point: LatLon, coords: readonly LatLon[]): NearestOnPath {
  if (coords.length === 0) return { distance: Infinity, point: [NaN, NaN], along: 0 };
  if (coords.length === 1) return { distance: haversine(point, coords[0]), point: [coords[0][0], coords[0][1]], along: 0 };
  const kx = M_PER_DEG_LON_AT_EQUATOR * Math.cos((point[0] * Math.PI) / 180);
  const ky = M_PER_DEG_LAT;
  let best: NearestOnPath = { distance: Infinity, point: [coords[0][0], coords[0][1]], along: 0 };
  let travelled = 0;
  for (let i = 0; i + 1 < coords.length; i++) {
    const ax = (coords[i][1] - point[1]) * kx;
    const ay = (coords[i][0] - point[0]) * ky;
    const dx = (coords[i + 1][1] - coords[i][1]) * kx;
    const dy = (coords[i + 1][0] - coords[i][0]) * ky;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    const distance = Math.hypot(ax + t * dx, ay + t * dy);
    const length = Math.sqrt(len2);
    if (distance < best.distance) {
      best = {
        distance,
        point: [
          coords[i][0] + t * (coords[i + 1][0] - coords[i][0]),
          coords[i][1] + t * (coords[i + 1][1] - coords[i][1]),
        ],
        along: travelled + t * length,
      };
    }
    travelled += length;
  }
  return best;
}

/** Distance in metres from a point to the nearest part of a path. */
export const distanceToPath = (point: LatLon, coords: readonly LatLon[]): number =>
  nearestOnPath(point, coords).distance;

/**
 * Remove short out-and-back stretches from inside a line: places where the
 * path goes up a side street (at most `maxLength` metres) and comes straight
 * back the same way.
 */
export function removeBacktracks<T extends LatLon>(line: readonly T[], maxLength = 75): T[] {
  const out = line.slice();
  for (let i = 1; i < out.length - 1; i++) {
    let k = 0;
    while (i - 1 - k >= 0 && i + 1 + k < out.length && haversine(out[i - 1 - k], out[i + 1 + k]) < 1.5) k++;
    if (!k) continue;
    if (pathLength(out.slice(i, i + k + 1)) > maxLength) continue;
    out.splice(i - k + 1, 2 * k);
    i -= k;
  }
  return out;
}

/**
 * Douglas-Peucker simplification: the indices of the vertices to keep so the
 * simplified line stays within `tolerance` metres of the original. The first
 * and last vertices are always kept. Indices are ascending.
 *
 * Projects onto a flat plane around the line's first vertex, which suits
 * lines up to a few hundred km.
 */
export function simplifyIndices(line: readonly LatLon[], tolerance: number): number[] {
  const n = line.length;
  if (n <= 2) return line.map((_, i) => i);
  const lat0 = (line[0][0] * Math.PI) / 180;
  const flat = line.map(([lat, lon]) => [lon * M_PER_DEG_LON_AT_EQUATOR * Math.cos(lat0), lat * M_PER_DEG_LAT]);
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: Array<[number, number]> = [[0, n - 1]];
  const tol2 = tolerance * tolerance;
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const dx = flat[b][0] - flat[a][0];
    const dy = flat[b][1] - flat[a][1];
    const len2 = dx * dx + dy * dy;
    let worst = -1;
    let worstDist = tol2;
    for (let i = a + 1; i < b; i++) {
      const px = flat[i][0] - flat[a][0];
      const py = flat[i][1] - flat[a][1];
      const t = len2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0;
      const d = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      if (d > worstDist) {
        worst = i;
        worstDist = d;
      }
    }
    if (worst > 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  const out: number[] = [];
  keep.forEach((k, i) => {
    if (k) out.push(i);
  });
  return out;
}

/** Douglas-Peucker simplification of a line, keeping it within `tolerance` metres. */
export function simplify<T extends LatLon>(line: readonly T[], tolerance: number): T[] {
  return simplifyIndices(line, tolerance).map((i) => line[i]);
}

/**
 * Bounding box in GeoJSON order: [west, south, east, north]. Null for no
 * coordinates. Does not handle lines crossing the antimeridian.
 */
export function bbox(coords: readonly LatLon[]): [west: number, south: number, east: number, north: number] | null {
  if (!coords.length) return null;
  let south = Infinity;
  let north = -Infinity;
  let west = Infinity;
  let east = -Infinity;
  for (const [lat, lon] of coords) {
    if (lat < south) south = lat;
    if (lat > north) north = lat;
    if (lon < west) west = lon;
    if (lon > east) east = lon;
  }
  return [west, south, east, north];
}
