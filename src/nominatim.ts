/**
 * A polite client for OpenStreetMap's Nominatim geocoder.
 *
 * Nominatim's usage policy (https://operations.osmfoundation.org/policies/nominatim/)
 * allows at most one request per second, asks for results to be cached, and
 * forbids autocomplete (a lookup on every keystroke). Every client therefore
 * runs its requests through one queue spaced `intervalMs` apart and remembers
 * answers. Search on an explicit action such as Enter, not while typing.
 *
 * Make one client per app and share it; two clients means two queues.
 */

export interface NominatimOptions {
  /** Default https://nominatim.openstreetmap.org. Point at your own instance for heavy use. */
  baseUrl?: string;
  /**
   * Identifies your app, as the policy requires. Sent as User-Agent outside
   * browsers (browsers do not let a page set it; they send the Referer).
   */
  userAgent?: string;
  /** Minimum spacing between requests in ms. Default 1100. */
  intervalMs?: number;
  /** Result language (Accept-Language). Default "en". */
  language?: string;
  /** Request timeout in ms. Default 15000. */
  timeoutMs?: number;
  /** Injected for tests or non-standard runtimes. Default: global fetch. */
  fetch?: typeof fetch;
  /** Injected for tests. Default: Date.now. */
  now?: () => number;
  /** Injected for tests. Default: setTimeout-based sleep. */
  sleep?: (ms: number) => Promise<void>;
}

export interface SearchOptions {
  /** Restrict results to this box: [west, north, east, south]. */
  viewbox?: readonly [number, number, number, number] | null;
  /** Maximum results. Default 3. */
  limit?: number;
}

export interface Place {
  lat: number;
  lon: number;
  /** Nominatim's display name. */
  name: string;
  /** Diagonal of the place's bounding box in metres (0 when unknown): how big it is. */
  extent: number;
  /** Bounding box as [west, north, east, south], or null. */
  bbox: [west: number, north: number, east: number, south: number] | null;
  /** Two-letter country code, or null. */
  country: string | null;
}

export interface Address {
  /** A short readable line: name, street, locality, region. */
  address: string | null;
  /** The district or locality. */
  place: string | null;
  /** The town or city. */
  town: string | null;
  /** Two-letter country code. */
  country: string | null;
}

export interface NominatimClient {
  search(query: string, options?: SearchOptions): Promise<Place[]>;
  reverse(lat: number, lon: number): Promise<Address>;
}

interface RawPlace {
  lat: string;
  lon: string;
  display_name: string;
  boundingbox?: string[];
  name?: string;
  address?: Record<string, string | undefined>;
}

const isBrowser = () => typeof (globalThis as { window?: unknown }).window !== 'undefined';

/** Bounding box as [west, north, east, south], or null. */
function bboxOf(d: RawPlace): Place['bbox'] {
  const [south, north, west, east] = (d.boundingbox || []).map(Number);
  return [south, north, west, east].every(Number.isFinite) ? [west, north, east, south] : null;
}

/** How big the place is: the diagonal of its bounding box in metres. */
function extentOf(d: RawPlace): number {
  const [south, north, west, east] = (d.boundingbox || []).map(Number);
  if (![south, north, west, east].every(Number.isFinite)) return 0;
  const dy = (north - south) * 110540;
  const dx = (east - west) * 111320 * Math.cos((Number(d.lat) * Math.PI) / 180);
  return Math.hypot(dx, dy);
}

function addressOf(data: RawPlace): Address {
  const a = data.address || {};
  // House number and street, then the locality: enough to recognise the
  // place without the full postal address.
  const street = [a.house_number, a.road || a.pedestrian || a.path || a.cycleway].filter(Boolean).join(' ');
  const place = a.neighbourhood || a.suburb || a.village || a.town || a.city_district || a.city || a.county;
  const region = a.city && a.city !== place ? a.city : a.county && a.county !== place ? a.county : a.state;
  const parts = [data.name && data.name !== a.road ? data.name : null, street || null, place || null, region || null].filter(
    (p): p is string => Boolean(p),
  );
  return {
    address: [...new Set(parts)].slice(0, 4).join(', ') || data.display_name || null,
    place: place || region || null,
    town: a.city || a.town || a.village || a.municipality || a.county || a.state || null,
    country: a.country_code || null,
  };
}

export function createNominatimClient(options: NominatimOptions = {}): NominatimClient {
  const baseUrl = (options.baseUrl || 'https://nominatim.openstreetmap.org').replace(/\/$/, '');
  const intervalMs = options.intervalMs ?? 1100;
  const language = options.language ?? 'en';
  const timeoutMs = options.timeoutMs ?? 15000;
  const doFetch = options.fetch ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const headers: Record<string, string> =
    options.userAgent && !isBrowser() ? { 'User-Agent': options.userAgent } : {};

  const cache = new Map<string, unknown>();
  let queue: Promise<unknown> = Promise.resolve();
  let lastRequest = -Infinity;

  /** Run `task` after every earlier request, at least `intervalMs` after the last one. */
  function enqueue<T>(key: string, task: () => Promise<T>): Promise<T> {
    if (cache.has(key)) return Promise.resolve(cache.get(key) as T);
    const job = queue.then(async () => {
      if (cache.has(key)) return cache.get(key) as T; // an identical request ahead of us filled it
      const wait = intervalMs - (now() - lastRequest);
      if (wait > 0) await sleep(wait);
      lastRequest = now();
      const result = await task();
      cache.set(key, result);
      return result;
    });
    queue = job.catch(() => {});
    return job;
  }

  async function get(path: string, params: Record<string, string>): Promise<unknown> {
    const url = new URL(`${baseUrl}/${path}`);
    url.search = new URLSearchParams({ format: 'jsonv2', 'accept-language': language, ...params }).toString();
    const res = await doFetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`Nominatim ${path} failed (HTTP ${res.status})`);
    return res.json();
  }

  return {
    search(query, { viewbox = null, limit = 3 } = {}) {
      const key = `q|${query.trim().toLowerCase()}|${limit}|${viewbox ? viewbox.map((v) => v.toFixed(3)).join(',') : ''}`;
      return enqueue(key, async () => {
        const data = (await get('search', {
          q: query,
          limit: String(limit),
          addressdetails: '1',
          ...(viewbox ? { viewbox: viewbox.join(','), bounded: '1' } : {}),
        })) as RawPlace[];
        return data
          .map((d) => ({
            lat: Number(d.lat),
            lon: Number(d.lon),
            name: d.display_name,
            extent: extentOf(d),
            bbox: bboxOf(d),
            country: d.address?.country_code || null,
          }))
          .filter((d) => Number.isFinite(d.lat) && Number.isFinite(d.lon));
      });
    },

    reverse(lat, lon) {
      const key = `@${lat.toFixed(4)},${lon.toFixed(4)}`;
      return enqueue(key, async () => {
        const data = (await get('reverse', { lat: String(lat), lon: String(lon), zoom: '17' })) as RawPlace;
        return addressOf(data);
      });
    },
  };
}
