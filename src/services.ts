/**
 * All of an app's map services from one setup: routing, map matching,
 * elevation and place lookups, each asked of your own servers first, then
 * Stadia Maps, then the public OpenStreetMap servers, using whichever the
 * setup names and the app's licence allows.
 *
 *   const geo = createGeoServices({
 *     use: 'commercial',
 *     selfHosted: { valhalla: 'https://valhalla.example.org', pelias: 'https://pelias.example.org/v1' },
 *     stadia: { apiKey: process.env.STADIA_API_KEY, paidPlan: true },
 *   });
 *   const trip = await geo.routing.route(stops, costingFor('walk'));
 *   const [place] = await geo.places.search('Zermatt');
 *   footer.innerHTML = geo.attribution;
 *
 * When a server turns a service away as not allowed (HTTP 401 or 403), that
 * service goes to the next server for the life of this object. When it is
 * down or overloaded (network failure, timeout, 5xx, 429), that request goes
 * to the next server. Any other failure, such as a route that does not exist,
 * is the answer and is not asked again elsewhere.
 *
 * The setup is plain JSON (apart from `fetch`), so a server can hand it to
 * the browser, and `geoConfigFromEnv` reads it from environment variables.
 */

import { createOpenMeteoClient, createOpenTopoDataClient, type ElevationSource } from './elevation.js';
import { isRefusal, isUnavailable } from './http.js';
import { createNominatimClient, type Address, type Place, type SearchOptions } from './nominatim.js';
import { createPeliasClient } from './pelias.js';
import { checkUse, creditsFor, creditsHtml, type Credit, type ProviderId, type Use } from './providers.js';
import { STADIA_PATHS, createValhallaClient, type CostingOptions, type Position, type Trip, type ValhallaClient, type ValhallaLocation, type ValhallaService } from './valhalla.js';

export { HttpError, isRefusal, isUnavailable } from './http.js';
export type { Address, Place, SearchOptions } from './nominatim.js';
export type { Credit, ProviderId, Use } from './providers.js';

export interface GeoServicesConfig {
  /** What the app is. A commercial app is never sent to a provider whose terms do not allow it. Default 'personal'. */
  use?: Use;
  /** Your own servers, asked first. */
  selfHosted?: {
    /** A Valhalla server, e.g. https://valhalla.example.org. */
    valhalla?: string;
    /** Its paths, when it is not laid out as stock Valhalla. */
    valhallaPaths?: Partial<Record<ValhallaService, string>>;
    /** A Pelias geocoder, up to its version: https://pelias.example.org/v1. */
    pelias?: string;
    /** A Nominatim server, used for places when there is no `pelias`. */
    nominatim?: string;
    /** An Open Topo Data server and the dataset to ask, for heights before anything else. */
    elevation?: { url: string; dataset: string };
    /**
     * Credit for the data your servers use beyond OpenStreetMap's, such as
     * PROVIDERS['terrain-tiles'].credits when your Valhalla has elevation
     * tiles, or PROVIDERS.srtm.credits for an SRTM dataset.
     */
    credits?: Credit[];
    /** Sent with every request to these servers, such as an Authorization header. */
    headers?: Record<string, string>;
  } | null;
  /** A Stadia Maps account, asked next. */
  stadia?: {
    /** The account's key. Not needed in a browser on a registered domain (`domain`). */
    apiKey?: string | null;
    /** The page's domain is registered with the account, so no key is needed in the browser. */
    domain?: boolean;
    /** The account is on a paid plan, which a commercial app needs. */
    paidPlan?: boolean;
    /** Default https://api.stadiamaps.com (or a proxy in front of it). */
    baseUrl?: string;
  } | null;
  /** Fall back to the public OpenStreetMap servers (FOSSGIS's Valhalla, Nominatim). Default true. */
  publicServers?: boolean;
  /**
   * Open-Meteo for heights when the routing servers have none. Default: the
   * free API, which a commercial app may not use; give a paid plan's
   * `apiKey` for that, or false to leave it out.
   */
  openMeteo?: boolean | { apiKey?: string | null; baseUrl?: string };
  /** Identifies the app to the servers (outside browsers). The public servers require one. */
  userAgent?: string;
  /** Request timeout in ms. */
  timeoutMs?: number;
  /** Injected for tests or non-standard runtimes. */
  fetch?: typeof fetch;
  /** Told when a service moves to the next server. Default: console.warn for refusals. */
  onFallback?: (event: { service: string; from: ProviderId; reason: 'refused' | 'unavailable'; error: unknown }) => void;
}

export interface GeoServices {
  routing: {
    route(locations: ReadonlyArray<Position | ValhallaLocation>, options: CostingOptions): Promise<Trip>;
    match(points: ReadonlyArray<Position>, options: CostingOptions): Promise<Trip>;
    /** Heights from the routing servers only; `elevation` adds the fallback. */
    height(points: ReadonlyArray<Position>): Promise<Array<number | null>>;
  };
  places: {
    search(query: string, options?: SearchOptions): Promise<Place[]>;
    reverse(lat: number, lon: number): Promise<Address>;
  };
  /** Height in metres for each point: your elevation server, then the routing servers, then Open-Meteo, until one has heights. */
  elevation(points: ReadonlyArray<Position>): Promise<Array<number | null>>;
  /** Which providers each kind of service may use, in the order they are asked. */
  providers: { routing: ProviderId[]; places: ProviderId[]; elevation: ProviderId[] };
  /** Credit for every provider that may answer; `attribution` is the same as HTML. */
  credits: Credit[];
  attribution: string;
  /** For the developer: providers left out, and light-use servers in use. */
  cautions: string[];
  /** Whether a service (route, match, height, search, reverse) is still asked of a provider. */
  serves(provider: ProviderId, service: string): boolean;
}

interface Source<C> {
  provider: ProviderId;
  client: C;
}

const STADIA = 'https://api.stadiamaps.com';

export function createGeoServices(config: GeoServicesConfig = {}): GeoServices {
  const use = config.use ?? 'personal';
  const common = { userAgent: config.userAgent, timeoutMs: config.timeoutMs, fetch: config.fetch };
  const cautions: string[] = [];
  const allowed = (provider: ProviderId, paidPlan = false) => {
    const check = checkUse(provider, use, { paidPlan });
    if (check.reason && !cautions.includes(check.reason)) cautions.push(check.reason);
    return check.allowed;
  };

  const routing: Source<ValhallaClient>[] = [];
  const places: Source<{ search: GeoServices['places']['search']; reverse: GeoServices['places']['reverse'] }>[] = [];
  const own = config.selfHosted;
  if (own?.valhalla) {
    routing.push({ provider: 'self-hosted', client: createValhallaClient({ ...common, headers: own.headers, baseUrl: own.valhalla, paths: own.valhallaPaths }) });
  }
  if (own?.pelias) places.push({ provider: 'self-hosted', client: createPeliasClient({ ...common, headers: own.headers, baseUrl: own.pelias }) });
  else if (own?.nominatim) {
    places.push({ provider: 'self-hosted', client: createNominatimClient({ ...common, headers: own.headers, baseUrl: own.nominatim, intervalMs: 0 }) });
  }

  const stadia = config.stadia;
  if (stadia && (stadia.apiKey || stadia.domain) && allowed('stadia', stadia.paidPlan)) {
    const base = (stadia.baseUrl || STADIA).replace(/\/$/, '');
    const account = { ...common, apiKey: stadia.apiKey || null };
    // Stadia's paths by name, so a baseUrl pointing at a proxy still works.
    routing.push({ provider: 'stadia', client: createValhallaClient({ ...account, baseUrl: base, paths: STADIA_PATHS }) });
    places.push({ provider: 'stadia', client: createPeliasClient({ ...account, baseUrl: `${base}/geocoding/v1` }) });
  }

  if (config.publicServers !== false) {
    if (allowed('fossgis-valhalla')) routing.push({ provider: 'fossgis-valhalla', client: createValhallaClient(common) });
    // The public Nominatim allows one request a second; the client keeps to it.
    if (allowed('nominatim')) places.push({ provider: 'nominatim', client: createNominatimClient({ ...common, intervalMs: 1100 }) });
  }

  const ownElevation: ElevationSource | null = own?.elevation
    ? createOpenTopoDataClient({ ...common, headers: own.headers, baseUrl: own.elevation.url, dataset: own.elevation.dataset })
    : null;
  let openMeteo: ElevationSource | null = null;
  if (config.openMeteo !== false) {
    const paid = typeof config.openMeteo === 'object' ? config.openMeteo : {};
    if (allowed('open-meteo', Boolean(paid.apiKey))) openMeteo = createOpenMeteoClient({ ...common, apiKey: paid.apiKey, baseUrl: paid.baseUrl });
  }

  const refused = new Set<string>();
  const onFallback =
    config.onFallback ??
    (({ service, from, reason, error }) => {
      if (reason === 'refused') console.warn(`${from} refused ${service} (HTTP ${(error as { status?: number }).status}); using the next server.`);
    });

  /** Ask each source in turn for `service`, moving on only when one refuses or is unavailable. */
  async function first<C, T>(service: string, sources: Source<C>[], ask: (client: C) => Promise<T>): Promise<T> {
    let lastError: unknown = null;
    for (const { provider, client } of sources) {
      if (refused.has(`${provider}:${service}`)) continue;
      try {
        return await ask(client);
      } catch (err) {
        if (isRefusal(err)) {
          refused.add(`${provider}:${service}`);
          onFallback({ service, from: provider, reason: 'refused', error: err });
        } else if (isUnavailable(err)) {
          onFallback({ service, from: provider, reason: 'unavailable', error: err });
        } else {
          throw err;
        }
        lastError = err;
      }
    }
    throw lastError ?? new Error(`No server is set up, or allowed for ${use} use, for ${service}`);
  }

  const routingServices: GeoServices['routing'] = {
    route: (locations, options) => first('route', routing, (c) => c.route(locations, options)),
    match: (points, options) => first('match', routing, (c) => c.match(points, options)),
    height: (points) => first('height', routing, (c) => c.height(points)),
  };

  const elevationProviders: ProviderId[] = [
    ...(ownElevation ? ['self-hosted' as const] : []),
    ...routing.map((s) => s.provider),
    ...(openMeteo ? ['open-meteo' as const] : []),
  ];
  const everyProvider = new Set<ProviderId>([...routing.map((s) => s.provider), ...places.map((s) => s.provider), ...elevationProviders]);
  const credits = creditsFor(everyProvider);
  // Your own data's credits, before OpenStreetMap's (which creditsFor puts last).
  for (const credit of own?.credits ?? []) {
    if (credits.some((c) => c.text === credit.text)) continue;
    const osm = credits.findIndex((c) => c.text === '© OpenStreetMap contributors');
    credits.splice(osm < 0 ? credits.length : osm, 0, credit);
  }

  return {
    routing: routingServices,
    places: {
      search: (query, options) => first('search', places, (c) => c.search(query, options)),
      reverse: (lat, lon) => first('reverse', places, (c) => c.reverse(lat, lon)),
    },
    async elevation(points) {
      if (!points.length) return [];
      let failure: unknown = null;
      if (ownElevation) {
        try {
          const heights = await ownElevation.height(points);
          if (heights.some((h) => h != null)) return heights;
        } catch (err) {
          failure = err;
        }
      }
      if (routing.length) {
        try {
          const heights = await routingServices.height(points);
          if (heights.some((h) => h != null)) return heights;
        } catch (err) {
          failure = err;
        }
      }
      if (openMeteo) return openMeteo.height(points);
      if (failure) throw failure;
      return points.map(() => null);
    },
    providers: {
      routing: routing.map((s) => s.provider),
      places: places.map((s) => s.provider),
      elevation: elevationProviders,
    },
    credits,
    attribution: creditsHtml(credits),
    cautions,
    serves: (provider, service) =>
      [...routing, ...places].some((s) => s.provider === provider) && !refused.has(`${provider}:${service}`),
  };
}

/**
 * The setup from environment variables:
 *   GEO_USE              personal (default) or commercial
 *   VALHALLA_URL         your own Valhalla server
 *   PELIAS_URL           your own Pelias geocoder (…/v1)
 *   NOMINATIM_URL        your own Nominatim server (when there is no Pelias)
 *   ELEVATION_URL        your own Open Topo Data server, with
 *   ELEVATION_DATASET    its dataset (default srtm90m)
 *   STADIA_API_KEY       a Stadia Maps key
 *   STADIA_DOMAIN_AUTH   1 when the site's domain is registered with Stadia
 *   STADIA_PAID_PLAN     1 when the Stadia account is on a paid plan
 *   STADIA_API_URL       a proxy in front of Stadia
 *   GEO_PUBLIC_SERVERS   0 to never use the public servers
 *   OPEN_METEO_API_KEY   a paid Open-Meteo plan's key
 *   OPEN_METEO           0 to leave Open-Meteo out
 */
export function geoConfigFromEnv(env: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}): GeoServicesConfig {
  const on = (name: string) => env[name] === '1' || env[name] === 'true';
  const off = (name: string) => env[name] === '0' || env[name] === 'false';
  const selfHosted = {
    ...(env.VALHALLA_URL ? { valhalla: env.VALHALLA_URL } : {}),
    ...(env.PELIAS_URL ? { pelias: env.PELIAS_URL } : {}),
    ...(env.NOMINATIM_URL ? { nominatim: env.NOMINATIM_URL } : {}),
    ...(env.ELEVATION_URL ? { elevation: { url: env.ELEVATION_URL, dataset: env.ELEVATION_DATASET || 'srtm90m' } } : {}),
  };
  const stadia =
    env.STADIA_API_KEY || on('STADIA_DOMAIN_AUTH')
      ? {
          apiKey: env.STADIA_API_KEY || null,
          domain: on('STADIA_DOMAIN_AUTH'),
          paidPlan: on('STADIA_PAID_PLAN'),
          ...(env.STADIA_API_URL ? { baseUrl: env.STADIA_API_URL } : {}),
        }
      : null;
  return {
    use: env.GEO_USE === 'commercial' ? 'commercial' : 'personal',
    selfHosted: Object.keys(selfHosted).length ? selfHosted : null,
    stadia,
    publicServers: !off('GEO_PUBLIC_SERVERS'),
    openMeteo: off('OPEN_METEO') ? false : env.OPEN_METEO_API_KEY ? { apiKey: env.OPEN_METEO_API_KEY } : true,
  };
}
