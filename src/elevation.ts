/**
 * Heights along a line: clients for Open Topo Data (an open-source server you
 * run yourself) and Open-Meteo (a hosted API), and helpers for sampling a
 * route, filling gaps and adding up the climb.
 *
 * Open-Meteo's free API is for non-commercial use; with an `apiKey` the
 * client uses the paid (commercial) address instead. Its elevation data is
 * Copernicus GLO-90: credit both (see PROVIDERS['open-meteo']).
 */

import { cumulative, pathLength, type LatLon } from './geometry.js';
import { createHttp, type ServiceOptions } from './http.js';

export { HttpError, isRefusal, isUnavailable } from './http.js';

export interface OpenMeteoOptions extends ServiceOptions {
  /**
   * Default https://api.open-meteo.com (free, non-commercial), or
   * https://customer-api.open-meteo.com when `apiKey` is given.
   */
  baseUrl?: string;
  /** A paid plan's key, sent as `apikey`. */
  apiKey?: string | null;
  /**
   * Most points asked for per line. A longer line is thinned to this many
   * and each point takes the height of the nearest sample before it, which
   * keeps a long route to a few requests. Default 400; Infinity asks for all.
   */
  maxSamples?: number;
}

export interface ElevationSource {
  /** Height in metres for each point (null where unknown). */
  height(points: ReadonlyArray<LatLon>): Promise<Array<number | null>>;
}

/** Open-Meteo answers at most 100 points a request. */
const PER_REQUEST = 100;

export function createOpenMeteoClient(options: OpenMeteoOptions = {}): ElevationSource {
  const baseUrl = (options.baseUrl || (options.apiKey ? 'https://customer-api.open-meteo.com' : 'https://api.open-meteo.com')).replace(/\/$/, '');
  const maxSamples = Math.max(2, options.maxSamples ?? 400);
  const http = createHttp(options, 25000, 'apikey');

  return {
    async height(points) {
      if (!points.length) return [];
      const step = Math.max(1, Math.ceil(points.length / maxSamples));
      const picked = points.filter((_, i) => i % step === 0 || i === points.length - 1);
      const sampled: Array<number | null> = [];
      for (let i = 0; i < picked.length; i += PER_REQUEST) {
        const chunk = picked.slice(i, i + PER_REQUEST);
        const data = await http.get(
          `${baseUrl}/v1/elevation`,
          { latitude: chunk.map((c) => c[0].toFixed(5)).join(','), longitude: chunk.map((c) => c[1].toFixed(5)).join(',') },
          'Open-Meteo elevation',
        );
        const got = (data as { elevation?: unknown }).elevation;
        if (!Array.isArray(got) || got.length !== chunk.length) throw new Error('Unexpected Open-Meteo response');
        sampled.push(...got.map((h) => (typeof h === 'number' && Number.isFinite(h) ? h : null)));
      }
      // Back to one height per point: the nearest sample at or before it.
      let k = -1;
      return points.map((_, i) => {
        if (i % step === 0 || i === points.length - 1) k++;
        return sampled[Math.min(k, sampled.length - 1)];
      });
    },
  };
}

export interface OpenTopoDataOptions extends ServiceOptions {
  /** Your Open Topo Data server, e.g. https://elevation.example.org (no /v1). */
  baseUrl: string;
  /** The dataset to ask, as the server names it: srtm90m, srtm30m, eudem25m, mapzen, aster30m… */
  dataset: string;
  /** Points per request; the server's max_locations_per_request (default 100). */
  maxPerRequest?: number;
}

/**
 * A client for Open Topo Data (https://www.opentopodata.org/), an
 * open-source (MIT) elevation server you can run yourself over open data
 * such as SRTM or EU-DEM. Credit the dataset you load (PROVIDERS.srtm, for
 * example). Its public instance is limited (1 call a second, 1,000 a day)
 * and states no terms for commercial use: run your own.
 */
export function createOpenTopoDataClient(options: OpenTopoDataOptions): ElevationSource {
  const baseUrl = options.baseUrl.replace(/\/$/, '');
  const per = Math.max(1, options.maxPerRequest ?? 100);
  const http = createHttp(options, 25000);
  return {
    async height(points) {
      const out: Array<number | null> = [];
      for (let i = 0; i < points.length; i += per) {
        const chunk = points.slice(i, i + per);
        const data = await http.get(
          `${baseUrl}/v1/${encodeURIComponent(options.dataset)}`,
          { locations: chunk.map(([lat, lon]) => `${lat.toFixed(6)},${lon.toFixed(6)}`).join('|') },
          'Open Topo Data elevation',
        );
        const results = (data as { results?: Array<{ elevation?: unknown }> }).results;
        if (!Array.isArray(results) || results.length !== chunk.length) throw new Error('Unexpected Open Topo Data response');
        out.push(...results.map((r) => (typeof r?.elevation === 'number' && Number.isFinite(r.elevation) ? r.elevation : null)));
      }
      return out;
    },
  };
}

/** The point `d` metres along a line, given its cumulative distances. `hint` speeds up calls in order. */
function positionAt(coords: ReadonlyArray<LatLon>, cum: number[], d: number, hint: { i: number }): LatLon {
  let i = hint.i;
  while (i < cum.length - 2 && cum[i + 1] < d) i++;
  hint.i = i;
  const span = cum[i + 1] - cum[i];
  const f = span > 0 ? Math.min(1, Math.max(0, (d - cum[i]) / span)) : 0;
  return [coords[i][0] + (coords[i + 1][0] - coords[i][0]) * f, coords[i][1] + (coords[i + 1][1] - coords[i][1]) * f];
}

export interface Samples {
  /** The sample points. */
  coords: LatLon[];
  /** Each sample's distance from the start, in metres. */
  dist: number[];
  /** The whole length, in metres. */
  total: number;
}

/**
 * Evenly spaced samples along consecutive lines (a route's legs), for an
 * elevation lookup: at most `maxSamples`, at least `minSpacing` metres
 * apart, the very end included.
 */
export function samplePath(lines: ReadonlyArray<ReadonlyArray<LatLon>>, maxSamples = 3000, minSpacing = 25): Samples {
  const total = lines.reduce((s, c) => s + pathLength(c as LatLon[]), 0);
  const spacing = Math.max(minSpacing, total / maxSamples);
  const coords: LatLon[] = [];
  const dist: number[] = [];
  let offset = 0;
  let next = 0;
  for (const line of lines) {
    if (line.length < 2) continue;
    const cum = cumulative(line as LatLon[]);
    const len = cum[cum.length - 1];
    const hint = { i: 0 };
    while (next <= offset + len) {
      coords.push(positionAt(line, cum, next - offset, hint));
      dist.push(next);
      next += spacing;
    }
    offset += len;
  }
  const last = lines[lines.length - 1];
  if (last && last.length && dist[dist.length - 1] < total) {
    coords.push([last[last.length - 1][0], last[last.length - 1][1]]);
    dist.push(total);
  }
  return { coords, dist, total };
}

/** Missing heights replaced by the nearest known one before (or, at the start, after). Null when none is known. */
export function fillElevation(heights: ReadonlyArray<number | null | undefined>): number[] | null {
  const out = heights.map((h) => (typeof h === 'number' && Number.isFinite(h) ? h : null));
  let last = out.find((h): h is number => h != null);
  if (last == null) return null;
  for (let i = 0; i < out.length; i++) {
    if (out[i] == null) out[i] = last;
    else last = out[i] as number;
  }
  return out as number[];
}

/** Total climb and descent in metres, smoothed, ignoring wiggles smaller than `threshold` metres. */
export function elevationGain(heights: ReadonlyArray<number> | null, threshold = 2): { gain: number; loss: number } {
  if (!heights || heights.length < 2) return { gain: 0, loss: 0 };
  const smooth = heights.map((_, i) => {
    let sum = 0;
    let count = 0;
    for (let k = Math.max(0, i - 2); k <= Math.min(heights.length - 1, i + 2); k++) {
      sum += heights[k];
      count++;
    }
    return sum / count;
  });
  let gain = 0;
  let loss = 0;
  let ref = smooth[0];
  for (const h of smooth) {
    if (h - ref >= threshold) {
      gain += h - ref;
      ref = h;
    } else if (ref - h >= threshold) {
      loss += ref - h;
      ref = h;
    }
  }
  return { gain, loss };
}

/** The height `d` metres along a sampled profile, between its samples. `hint` speeds up calls in order. */
export function heightAt(profile: { dist: ReadonlyArray<number>; heights: ReadonlyArray<number> }, d: number, hint = { i: 0 }): number {
  const { dist, heights } = profile;
  if (dist.length < 2) return heights[0];
  let i = hint.i;
  while (i < dist.length - 2 && dist[i + 1] < d) i++;
  hint.i = i;
  const span = dist[i + 1] - dist[i];
  const f = span > 0 ? Math.min(1, Math.max(0, (d - dist[i]) / span)) : 0;
  return heights[i] + (heights[i + 1] - heights[i]) * f;
}
