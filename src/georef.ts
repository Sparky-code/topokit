/**
 * Where on Earth a map picture sits: a screenshot of a north-up web map is a
 * scaled, shifted copy of the Web Mercator plane, so placing it means finding
 * three numbers (scale and x, y shift). A `Transform` is { scale, tx, ty }
 * with  mercator = scale × pixel + t,  on the unit square of `toMercator`.
 *
 * Pure maths: reading place names off the picture (OCR) and looking them up
 * (a geocoder) happen elsewhere. `fitLabels` finds the placement that most of
 * those lookups agree on; `refineToPath` nudges it until a traced line sits
 * on the street network.
 */

import type { LatLon } from './geometry.js';
import { EQUATOR_M, fromMercator, toMercator } from './mercator.js';

export type Pixel = readonly [x: number, y: number];

export interface Transform {
  scale: number;
  tx: number;
  ty: number;
}

export const pixelToLatLon = (t: Transform, [px, py]: Pixel): [lat: number, lon: number] => fromMercator([t.scale * px + t.tx, t.scale * py + t.ty]);

export function latLonToPixel(t: Transform, position: LatLon): [x: number, y: number] {
  const [mx, my] = toMercator(position);
  return [(mx - t.tx) / t.scale, (my - t.ty) / t.scale];
}

/** Ground metres per picture pixel, at the latitude of the picture's middle row (`height` its height in pixels). */
export function pictureMetresPerPixel(t: Transform, height = 0): number {
  const [lat] = fromMercator([t.tx, t.scale * (height / 2) + t.ty]);
  return t.scale * EQUATOR_M * Math.cos((lat * Math.PI) / 180);
}

/** A guess that the place called `label`, found at lat/lon, is drawn at `pixel`. */
export interface LabelMatch {
  label: string;
  pixel: Pixel;
  lat: number;
  lon: number;
  /** How far off in pixels the label may sit from the place's point. */
  tolerance: number;
  /** The place's size in metres (a park, a district), which widens the tolerance. */
  extent?: number;
}

export interface LabelFit<M extends LabelMatch = LabelMatch> {
  transform: Transform;
  /** The guesses that agree, each with the tolerance it was held to. */
  inliers: Array<M & { m: [number, number]; allowed: number }>;
  /** How many different labels agree. */
  labels: number;
  /** Their support, with loosely placed labels counting for less. */
  score: number;
  /** Their typical distance from where they should be, as a share of their tolerance. */
  error: number;
}

/** Least-squares scale and shift taking pixel points onto Mercator points. */
export function solveTransform(
  pixels: ReadonlyArray<Pixel>,
  mercators: ReadonlyArray<readonly [number, number]>,
  weights: ReadonlyArray<number> | null = null,
): Transform | null {
  let sw = 0, px = 0, py = 0, mx = 0, my = 0;
  pixels.forEach((p, i) => {
    const w = weights ? weights[i] : 1;
    sw += w;
    px += w * p[0];
    py += w * p[1];
    mx += w * mercators[i][0];
    my += w * mercators[i][1];
  });
  if (!sw) return null;
  px /= sw; py /= sw; mx /= sw; my /= sw;
  let num = 0, den = 0;
  pixels.forEach((p, i) => {
    const w = weights ? weights[i] : 1;
    num += w * ((p[0] - px) * (mercators[i][0] - mx) + (p[1] - py) * (mercators[i][1] - my));
    den += w * ((p[0] - px) ** 2 + (p[1] - py) ** 2);
  });
  if (!(den > 0) || !(num > 0)) return null;
  const scale = num / den;
  return { scale, tx: mx - scale * px, ty: my - scale * py };
}

/**
 * Find the placement most labels agree on.
 *
 * `matches` are guesses of the form { label, pixel: [x, y], lat, lon,
 * tolerance, extent }: "the place called `label`, found at lat/lon, is drawn
 * at this pixel". Many are wrong (a same-named place in another country, a
 * label whose marker is elsewhere), so every pair of guesses proposes a
 * placement and the one with the most support wins.
 *
 * A label supports a placement when it lands within its pixel `tolerance`,
 * widened for a big place (`extent`, its size in metres): the name of a park
 * or a township can sit anywhere inside it. Wide tolerances count for less,
 * so three well-pinned labels outweigh three vague ones.
 *
 * Returns { transform, inliers, labels, score, error }, or null when fewer
 * than `minLabels` labels agree or their combined `score` is under
 * `minScore`.
 */
export function fitLabels<M extends LabelMatch>(
  matches: ReadonlyArray<M>,
  { minLabels = 3, minScore = 2.5, minBaseline = 60 } = {},
): LabelFit<M> | null {
  type Item = M & { m: [number, number]; metresPerMercator: number };
  const items: Item[] = matches.map((m) => ({
    ...m,
    m: toMercator([m.lat, m.lon]),
    metresPerMercator: EQUATOR_M * Math.cos((m.lat * Math.PI) / 180),
  }));
  const consensus = (t: Transform) => {
    const best = new Map<string, { it: Item; r: number; allowed: number }>();
    for (const it of items) {
      const r = Math.hypot((it.m[0] - t.tx) / t.scale - it.pixel[0], (it.m[1] - t.ty) / t.scale - it.pixel[1]);
      const allowed = Math.max(it.tolerance, (0.3 * (it.extent || 0)) / (t.scale * it.metresPerMercator));
      if (r > allowed) continue;
      const prev = best.get(it.label);
      if (!prev || r / allowed < prev.r / prev.allowed) best.set(it.label, { it, r, allowed });
    }
    let error = 0;
    let score = 0;
    for (const { r, allowed } of best.values()) {
      error += r / allowed;
      score += Math.min(1, 45 / allowed);
    }
    return {
      inliers: [...best.values()].map((v) => ({ ...v.it, allowed: v.allowed })) as LabelFit<M>['inliers'],
      labels: best.size,
      score,
      error: best.size ? error / best.size : Infinity,
    };
  };

  let winner: LabelFit<M> | null = null;
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      if (a.label === b.label) continue;
      const dp = [b.pixel[0] - a.pixel[0], b.pixel[1] - a.pixel[1]];
      const dm = [b.m[0] - a.m[0], b.m[1] - a.m[1]];
      const lp = Math.hypot(dp[0], dp[1]);
      const lm = Math.hypot(dm[0], dm[1]);
      if (lp < minBaseline || !lm) continue;
      // North-up: the two places must lie in the same direction from each
      // other on the image as on the ground.
      const cos = (dp[0] * dm[0] + dp[1] * dm[1]) / (lp * lm);
      const slack = Math.atan2(a.tolerance + b.tolerance, lp);
      if (cos <= 0 || Math.acos(Math.min(1, cos)) > slack + 0.03) continue;
      const scale = lm / lp;
      const t: Transform = { scale, tx: (a.m[0] + b.m[0]) / 2 - (scale * (a.pixel[0] + b.pixel[0])) / 2, ty: (a.m[1] + b.m[1]) / 2 - (scale * (a.pixel[1] + b.pixel[1])) / 2 };
      const found = consensus(t);
      if (!winner || found.score > winner.score + 1e-9 || (Math.abs(found.score - winner.score) <= 1e-9 && found.error < winner.error)) {
        winner = { ...found, transform: t };
      }
    }
  }
  if (!winner || winner.labels < minLabels || winner.score < minScore) return null;

  // Polish on everything that agreed, trusting tightly placed labels more.
  for (let round = 0; round < 3; round++) {
    const fit: LabelFit<M> = winner;
    const t = solveTransform(
      fit.inliers.map((it) => it.pixel),
      fit.inliers.map((it) => it.m),
      fit.inliers.map((it) => 1 / it.allowed ** 2),
    );
    if (!t) break;
    const found = consensus(t);
    if (found.score < fit.score - 1e-9) break;
    winner = { ...found, transform: t };
  }
  return winner;
}

/** Points every `step` pixels along a pixel path (ends included). */
export function resamplePixels(points: ReadonlyArray<Pixel>, step: number): Pixel[] {
  const out: Pixel[] = [points[0]];
  let carry = 0;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    const len = Math.hypot(bx - ax, by - ay);
    for (let d = step - carry; d < len; d += step) out.push([ax + ((bx - ax) * d) / len, ay + ((by - ay) * d) / len]);
    carry = (carry + len) % step;
  }
  out.push(points[points.length - 1]);
  return out;
}

function nearestOnLine(p: readonly [number, number], line: ReadonlyArray<readonly [number, number]>) {
  let best: [number, number] | null = null;
  let bestDist = Infinity;
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, ay] = line[i];
    const dx = line[i + 1][0] - ax;
    const dy = line[i + 1][1] - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / len2)) : 0;
    const q: [number, number] = [ax + t * dx, ay + t * dy];
    const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2;
    if (d < bestDist) {
      bestDist = d;
      best = q;
    }
  }
  return { point: best as [number, number], distance: Math.sqrt(bestDist) };
}

/**
 * Nudge a placement so the traced line sits on a path found on the street
 * network. `pixels` are samples along the traced line and `matched` is the
 * street path ([lat, lon]) the current placement snapped to. Each sample is
 * pulled to its nearest point on that path and the placement re-solved,
 * ignoring samples far off it (where the snap went a different way). `unit`
 * is the working precision in metres: 5 m for a street map, the size of a
 * pixel for a map of a whole region.
 * Returns { transform, error, worst }: the typical (median) and the 90th
 * percentile sample-to-path distance in metres before the nudge.
 */
export function refineToPath(
  pixels: ReadonlyArray<Pixel>,
  transform: Transform,
  matched: ReadonlyArray<LatLon>,
  unit = 5,
): { transform: Transform; error: number | null; worst: number | null } {
  const line = matched.map((p) => toMercator(p));
  const [lat] = fromMercator([transform.tx, transform.ty]);
  const toMetres = EQUATOR_M * Math.cos((lat * Math.PI) / 180);
  let current = transform;
  let error: number | null = null;
  let worst: number | null = null;
  // Pulling each sample to its nearest point only moves the placement a
  // fraction of the way each time (samples on a straight stretch cannot say
  // how far along it they belong), so repeat until it stops moving.
  for (let round = 0; round < 25; round++) {
    const pairs = pixels.map((px: Pixel) => ({
      px,
      ...nearestOnLine([current.scale * px[0] + current.tx, current.scale * px[1] + current.ty], line),
    }));
    const sorted = pairs.map((p) => p.distance).sort((a, b) => a - b);
    const median = sorted[sorted.length >> 1];
    if (round === 0) {
      error = median * toMetres;
      worst = sorted[Math.floor(sorted.length * 0.9)] * toMetres;
    }
    const keep = pairs.filter((p) => p.distance <= Math.max(2.5 * median, (6 * unit) / toMetres));
    const solved = solveTransform(keep.map((p) => p.px), keep.map((p) => p.point));
    if (!solved) break;
    const moved = Math.hypot(solved.tx - current.tx, solved.ty - current.ty) * toMetres;
    current = solved;
    if (moved < 0.2) break;
  }
  return { transform: current, error, worst };
}
