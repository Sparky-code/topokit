/**
 * Base maps: where the map pictures under everything come from, with the
 * credit each needs and whether an app may use it. Plain settings for
 * Leaflet (`raster.url`) or MapLibre (`style`, or `maplibreSource` for a
 * style you build yourself); nothing here draws a map.
 *
 *   const map = basemap('openfreemap-liberty', { use: 'commercial' });
 *   new maplibregl.Map({ container, style: map.style });
 *   L.tileLayer(basemap('osm').raster.url, { attribution: basemap('osm').attribution });
 */

import { checkUse, creditsFor, creditsHtml, type Credit, type ProviderId, type Use } from './providers.js';

export type { Credit, Use } from './providers.js';

export type BasemapId =
  | 'osm'
  | 'openfreemap-liberty'
  | 'openfreemap-bright'
  | 'openfreemap-positron'
  | 'stadia-outdoors'
  | 'stadia-alidade-smooth'
  | 'stadia-alidade-smooth-dark';

export interface RasterTiles {
  /** A Leaflet tile URL template ({z}/{x}/{y}, and {r} for "@2x" on sharp screens where supported). */
  url: string;
  maxZoom: number;
  /** Pixels per tile. */
  tileSize: number;
}

export interface Basemap {
  id: string;
  name: string;
  /** Who serves it. */
  provider: ProviderId;
  /** Picture tiles, for Leaflet or a MapLibre raster source. */
  raster?: RasterTiles;
  /** A MapLibre style URL: the whole look, ready to use. */
  style?: string;
  /** Vector tiles (TileJSON or pmtiles:// URL), for a MapLibre style you build yourself. */
  tiles?: string;
  /** Fonts for a style you build yourself. */
  glyphs?: string;
  /** The credit to show; `attribution` is the same as HTML. */
  credits: Credit[];
  attribution: string;
  /** Uses English names first where the local ones are in another script. */
  englishFirst?: boolean;
}

interface CatalogueEntry {
  name: string;
  provider: ProviderId;
  /** Providers whose credit it carries, besides its own. */
  also: ProviderId[];
  raster?: RasterTiles;
  style?: string;
  tiles?: string;
  glyphs?: string;
  englishFirst?: boolean;
  /** Needs `apiKey` outside localhost, unless the site's domain is registered (Stadia). */
  keyed?: boolean;
}

const OPENFREEMAP = { tiles: 'https://tiles.openfreemap.org/planet', glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf' };
const stadia = (style: string, name: string, englishFirst = false): CatalogueEntry => ({
  name,
  provider: 'stadia',
  also: [],
  raster: { url: `https://tiles.stadiamaps.com/tiles/${style}/{z}/{x}/{y}{r}.png`, maxZoom: 20, tileSize: 256 },
  style: `https://tiles.stadiamaps.com/styles/${style}.json`,
  tiles: 'https://tiles.stadiamaps.com/data/openmaptiles.json',
  keyed: true,
  englishFirst,
});

export const BASEMAPS: Readonly<Record<BasemapId, CatalogueEntry>> = {
  osm: {
    name: 'OpenStreetMap',
    provider: 'osm-tiles',
    also: [],
    raster: { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', maxZoom: 19, tileSize: 256 },
  },
  'openfreemap-liberty': { name: 'OpenFreeMap Liberty', provider: 'openfreemap', also: [], style: 'https://tiles.openfreemap.org/styles/liberty', ...OPENFREEMAP },
  'openfreemap-bright': { name: 'OpenFreeMap Bright', provider: 'openfreemap', also: [], style: 'https://tiles.openfreemap.org/styles/bright', ...OPENFREEMAP },
  'openfreemap-positron': { name: 'OpenFreeMap Positron', provider: 'openfreemap', also: [], style: 'https://tiles.openfreemap.org/styles/positron', ...OPENFREEMAP },
  'stadia-outdoors': stadia('outdoors', 'Stadia Outdoors', true),
  'stadia-alidade-smooth': stadia('alidade_smooth', 'Stadia Alidade Smooth'),
  'stadia-alidade-smooth-dark': stadia('alidade_smooth_dark', 'Stadia Alidade Smooth Dark'),
};

export interface BasemapOptions {
  /** What the app is. A commercial app is refused a base map whose terms do not allow it. Default 'personal'. */
  use?: Use;
  /** The account is on a plan that allows commercial use. */
  paidPlan?: boolean;
  /** Stadia API key, added to the URLs. Leave out on localhost, or where the site's domain is registered with Stadia. */
  apiKey?: string | null;
}

const withKey = (url: string, key: string | null | undefined) =>
  key ? `${url}${url.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(key)}` : url;

/**
 * A base map from the catalogue, ready to use. Throws when the app's `use`
 * does not allow it, naming the reason, so the choice is made at start-up
 * and not discovered on an invoice.
 */
export function basemap(id: BasemapId, options: BasemapOptions = {}): Basemap {
  const entry = BASEMAPS[id];
  if (!entry) throw new Error(`Unknown base map "${id}"`);
  const check = checkUse(entry.provider, options.use ?? 'personal', { paidPlan: options.paidPlan });
  if (!check.allowed) throw new Error(`Base map "${id}": ${check.reason}`);
  const key = entry.keyed ? options.apiKey : null;
  const credits = creditsFor([entry.provider, ...entry.also]);
  return {
    id,
    name: entry.name,
    provider: entry.provider,
    ...(entry.raster ? { raster: { ...entry.raster, url: withKey(entry.raster.url, key) } } : {}),
    ...(entry.style ? { style: withKey(entry.style, key) } : {}),
    ...(entry.tiles ? { tiles: withKey(entry.tiles, key) } : {}),
    ...(entry.glyphs ? { glyphs: entry.glyphs } : {}),
    ...(entry.englishFirst ? { englishFirst: true } : {}),
    credits,
    attribution: creditsHtml(credits),
  };
}

/** The catalogue's base maps an app may use, with a caution for each light-use one. */
export function availableBasemaps(options: Omit<BasemapOptions, 'apiKey'> = {}): Array<{ id: BasemapId; caution?: string }> {
  return (Object.keys(BASEMAPS) as BasemapId[]).flatMap((id) => {
    const check = checkUse(BASEMAPS[id].provider, options.use ?? 'personal', { paidPlan: options.paidPlan });
    return check.allowed ? [{ id, ...(check.reason ? { caution: check.reason } : {}) }] : [];
  });
}

export interface SelfHostedBasemap {
  name?: string;
  /** Vector tiles: a TileJSON URL, or pmtiles://https://… for a PMTiles file. */
  tiles?: string;
  /** Fonts, a {fontstack}/{range}.pbf template. */
  glyphs?: string;
  /** A MapLibre style URL, when the server serves one (TileServer GL, Martin). */
  style?: string;
  /** Picture tiles, when the server renders them. */
  raster?: RasterTiles;
  /** Built with the OpenMapTiles schema (as most are), which adds its credit. Default true. */
  openMapTiles?: boolean;
}

/** A base map from your own tile server. Only OpenStreetMap's data licence applies. */
export function selfHostedBasemap(options: SelfHostedBasemap): Basemap {
  if (!options.tiles && !options.style && !options.raster) throw new Error('A self-hosted base map needs tiles, a style or raster tiles');
  const credits = creditsFor(options.openMapTiles === false ? ['self-hosted'] : ['self-hosted', 'openmaptiles']);
  return {
    id: 'self-hosted',
    name: options.name ?? 'Own tiles',
    provider: 'self-hosted',
    ...(options.raster ? { raster: options.raster } : {}),
    ...(options.style ? { style: options.style } : {}),
    ...(options.tiles ? { tiles: options.tiles } : {}),
    ...(options.glyphs ? { glyphs: options.glyphs } : {}),
    credits,
    attribution: creditsHtml(credits),
  };
}

/** A MapLibre source for a base map, for a style you build yourself: its vector tiles, or failing that its pictures. */
export function maplibreSource(map: Basemap):
  | { type: 'vector'; url: string; attribution: string }
  | { type: 'raster'; tiles: string[]; tileSize: number; maxzoom: number; attribution: string } {
  if (map.tiles) return { type: 'vector', url: map.tiles, attribution: map.attribution };
  if (map.raster) {
    // MapLibre does not fill in {r}; ask for the plain tiles.
    return { type: 'raster', tiles: [map.raster.url.replace('{r}', '')], tileSize: map.raster.tileSize, maxzoom: map.raster.maxZoom, attribution: map.attribution };
  }
  throw new Error(`Base map "${map.id}" has only a ready-made style; use map.style`);
}
