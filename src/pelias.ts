/**
 * A client for Pelias geocoders: Stadia Maps' geocoding, or your own Pelias
 * server. It answers with the same shapes as the Nominatim client (`Place`,
 * `Address`), so an app can switch between them by changing which client it
 * calls, or fall back from one to the other.
 *
 * Requests go one at a time and answers are remembered for the life of the
 * client (Stadia's terms allow keeping results for the session on every
 * plan). There is no pause between requests: Pelias servers have no
 * one-a-second rule. Make one client per app and share it.
 */

import { boxExtent, createHttp, createQueue, type ServiceOptions } from './http.js';
import type { Address, Place, SearchOptions } from './nominatim.js';

export { HttpError, isRefusal, isUnavailable } from './http.js';
export type { Address, Place, SearchOptions } from './nominatim.js';

export interface PeliasOptions extends ServiceOptions {
  /**
   * The geocoder's address, up to and including its version:
   * https://api.stadiamaps.com/geocoding/v1 (the default) for Stadia Maps,
   * or for example https://pelias.example.org/v1 for your own server.
   */
  baseUrl?: string;
  /**
   * Stadia Maps key, sent as `api_key`. Not needed from a browser on a domain
   * registered with Stadia, nor for your own server.
   */
  apiKey?: string | null;
  /** Result language. Default "en". */
  language?: string;
}

export interface PeliasClient {
  search(query: string, options?: SearchOptions): Promise<Place[]>;
  /** The address at a position: the street or house first, else the district or town. */
  reverse(lat: number, lon: number): Promise<Address>;
}

/** A GeoJSON feature as Pelias returns it. */
export interface PeliasFeature {
  geometry?: { coordinates?: number[] };
  /** [west, south, east, north] */
  bbox?: number[];
  properties?: Record<string, string | undefined>;
}

/** A search result from a Pelias feature. */
export function placeOf(feature: PeliasFeature): Place {
  const [lon, lat] = (feature.geometry?.coordinates || []).map(Number);
  const p = feature.properties || {};
  const box = (feature.bbox || []).map(Number);
  const [west, south, east, north] = box;
  const bbox: Place['bbox'] = box.length === 4 && box.every(Number.isFinite) ? [west, north, east, south] : null;
  return {
    lat,
    lon,
    name: p.label || p.name || '',
    extent: bbox ? boxExtent(lat, west, north, east, south) : 0,
    bbox,
    country: countryOf(p),
  };
}

/** An address from a Pelias feature, read the way the Nominatim client reads one. */
export function addressOf(feature: PeliasFeature | null | undefined): Address {
  const p = feature?.properties || {};
  // House number first, as the Nominatim client writes it.
  const road = p.street || (p.layer === 'street' ? p.name : undefined);
  const street = [p.housenumber, road].filter(Boolean).join(' ');
  const named = p.name && !['address', 'street'].includes(p.layer || '') && p.name !== road ? p.name : null;
  const place = p.neighbourhood || p.borough || p.locality || p.localadmin || p.county;
  const region = p.locality && p.locality !== place ? p.locality : p.county && p.county !== place ? p.county : p.region;
  const parts = [named, street || null, place || null, region || null].filter((s): s is string => Boolean(s));
  return {
    address: [...new Set(parts)].slice(0, 4).join(', ') || p.label || null,
    place: place || region || null,
    town: p.locality || p.localadmin || p.county || p.region || null,
    country: countryOf(p),
  };
}

// Pelias gives `country_code` as ISO alpha-2 ("CZ"); Nominatim's is lower case.
const countryOf = (p: Record<string, string | undefined>) => p.country_code?.toLowerCase() || null;

const featuresOf = (data: unknown): PeliasFeature[] => {
  const features = (data as { features?: unknown } | null)?.features;
  return Array.isArray(features) ? features : [];
};

export function createPeliasClient(options: PeliasOptions = {}): PeliasClient {
  const baseUrl = (options.baseUrl || 'https://api.stadiamaps.com/geocoding/v1').replace(/\/$/, '');
  const http = createHttp(options);
  const enqueue = createQueue();
  const language = options.language ?? 'en';

  const get = async (path: string, params: Record<string, string | number>) =>
    featuresOf(
      await http.get(
        `${baseUrl}/${path}`,
        Object.fromEntries(Object.entries({ ...params, lang: language }).map(([k, v]) => [k, String(v)])),
        `Pelias ${path}`,
      ),
    );

  return {
    search(query, { viewbox = null, limit = 3 } = {}) {
      const key = `q|${query.trim().toLowerCase()}|${limit}|${viewbox ? viewbox.map((v) => v.toFixed(3)).join(',') : ''}`;
      const [west, north, east, south] = viewbox || [];
      return enqueue(key, async () =>
        (
          await get('search', {
            text: query,
            size: limit,
            ...(viewbox
              ? { 'boundary.rect.min_lon': west, 'boundary.rect.max_lon': east, 'boundary.rect.min_lat': south, 'boundary.rect.max_lat': north }
              : {}),
          })
        )
          .map(placeOf)
          .filter((d) => Number.isFinite(d.lat) && Number.isFinite(d.lon)),
      );
    },

    reverse(lat, lon) {
      const at = { 'point.lat': lat, 'point.lon': lon, size: 1 };
      return enqueue(`@${lat.toFixed(4)},${lon.toFixed(4)}`, async () => {
        // The street or house first, as Nominatim answers at street level; out
        // of town, where there is neither within reach, the district or town.
        const [street] = await get('reverse', { ...at, layers: 'address,street' });
        if (street) return addressOf(street);
        const [area] = await get('reverse', { ...at, layers: 'coarse' });
        return addressOf(area);
      });
    },
  };
}
