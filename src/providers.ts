/**
 * Who provides each map service, and on what terms: whether commercial use is
 * allowed, what credit must be shown, and what limits apply. The service and
 * base-map modules read this to refuse a provider an app may not use and to
 * build the credits line.
 *
 * Terms change. Each entry links to the provider's own policy and says when
 * it was last checked against it: read the policy before you rely on an
 * entry, and send a correction when it is out of date.
 */

export interface Credit {
  /** As written in the credits line, e.g. "© OpenStreetMap contributors". */
  text: string;
  href: string;
}

export type ProviderId =
  | 'openstreetmap'
  | 'openmaptiles'
  | 'osm-tiles'
  | 'nominatim'
  | 'fossgis-valhalla'
  | 'stadia'
  | 'openfreemap'
  | 'open-meteo'
  | 'terrain-tiles'
  | 'srtm'
  | 'self-hosted';

export interface Provider {
  id: ProviderId;
  name: string;
  /**
   * Commercial use (an app that charges, or is part of a business):
   *   yes        allowed
   *   paid-plan  only on a paid plan (with an API key)
   *   no         not allowed
   */
  commercial: 'yes' | 'paid-plan' | 'no';
  /** Shared, best-effort servers meant for light use: fine for development and a handful of users. */
  lightUseOnly: boolean;
  /** Credit to show wherever its data or pictures appear. */
  credits: Credit[];
  /** Limits and conditions worth knowing, in a sentence or two. */
  notes: string;
  /** The provider's own terms. */
  policy: string;
  /** When this entry was last checked against `policy` (YYYY-MM). */
  checked: string;
}

const OSM: Credit = { text: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright' };
const OMT: Credit = { text: '© OpenMapTiles', href: 'https://openmaptiles.org/' };

export const PROVIDERS: Readonly<Record<ProviderId, Provider>> = {
  openstreetmap: {
    id: 'openstreetmap',
    name: 'OpenStreetMap data',
    commercial: 'yes',
    lightUseOnly: false,
    credits: [OSM],
    notes:
      'The data under every service here. Open Database Licence: credit OpenStreetMap wherever its data is shown, and share a changed copy of the database itself under the same licence (results such as routes and maps are not affected).',
    policy: 'https://www.openstreetmap.org/copyright',
    checked: '2026-12',
  },
  openmaptiles: {
    id: 'openmaptiles',
    name: 'OpenMapTiles schema',
    commercial: 'yes',
    lightUseOnly: false,
    credits: [OMT, OSM],
    notes: 'Vector tiles in the OpenMapTiles layout, from whichever host, ask for this credit as well.',
    policy: 'https://openmaptiles.org/docs/terminology/attribution/',
    checked: '2026-12',
  },
  'osm-tiles': {
    id: 'osm-tiles',
    name: "OpenStreetMap's tile servers",
    commercial: 'yes',
    lightUseOnly: true,
    credits: [OSM],
    notes:
      'Run by volunteers on donated servers, best-effort with no guarantee. No heavy use, no bulk downloading or prefetching for offline use; apps must send a User-Agent that identifies them, web pages a Referer. Access may be blocked without notice, and commercial services are warned it may be withdrawn at any point. Covers only https://tile.openstreetmap.org.',
    policy: 'https://operations.osmfoundation.org/policies/tiles/',
    checked: '2026-12',
  },
  nominatim: {
    id: 'nominatim',
    name: "OpenStreetMap's Nominatim",
    commercial: 'yes',
    lightUseOnly: true,
    credits: [OSM],
    notes:
      'At most one request a second, caching on your side, an identifying User-Agent or Referer (not a library default), and no search-as-you-type (autocomplete). Bulk geocoding is discouraged and reselling results is not allowed. It must not be built into no-code, low-code or AI app builders.',
    policy: 'https://operations.osmfoundation.org/policies/nominatim/',
    checked: '2026-12',
  },
  'fossgis-valhalla': {
    id: 'fossgis-valhalla',
    name: 'Valhalla run by FOSSGIS',
    commercial: 'yes',
    lightUseOnly: true,
    credits: [OSM],
    notes:
      'A public server run by FOSSGIS e.V. for the OpenStreetMap community. No usage policy is published; treat it as shared and best-effort, for development and light use. In practice it takes at most ten locations in a route request.',
    policy: 'https://wiki.openstreetmap.org/wiki/Valhalla',
    checked: '2026-12',
  },
  stadia: {
    id: 'stadia',
    name: 'Stadia Maps',
    commercial: 'paid-plan',
    lightUseOnly: false,
    credits: [{ text: '© Stadia Maps', href: 'https://stadiamaps.com/' }, OMT, OSM],
    notes:
      'Needs an API key, or from a browser a domain registered with the account (localhost works without either). The free plan is for non-commercial or evaluation use only; commercial use needs an active paid plan (Starter and up). Paid in credits per request. Place-lookup results may be stored temporarily on any plan; keeping them (in your own database) needs Standard or higher. Credit text varies a little by map style: https://docs.stadiamaps.com/attribution/.',
    policy: 'https://stadiamaps.com/terms-of-service/',
    checked: '2026-12',
  },
  openfreemap: {
    id: 'openfreemap',
    name: 'OpenFreeMap',
    commercial: 'yes',
    lightUseOnly: false,
    credits: [{ text: 'OpenFreeMap', href: 'https://openfreemap.org/' }, OMT, OSM],
    notes:
      'Free vector tiles with no key and no limit on map views or requests, commercial use included. No guarantee of service and it may be discontinued without notice. No automated data collection except offline downloads of at most 3,000 tiles (50 MB). The credit may be left to MapLibre where its control is shown, but is required in prints, videos and other clients.',
    policy: 'https://openfreemap.org/tos/',
    checked: '2026-12',
  },
  'open-meteo': {
    id: 'open-meteo',
    name: 'Open-Meteo',
    commercial: 'paid-plan',
    lightUseOnly: false,
    credits: [
      { text: 'Elevation: Open-Meteo', href: 'https://open-meteo.com/' },
      { text: 'Copernicus GLO-90', href: 'https://spacedata.copernicus.eu/collections/copernicus-digital-elevation-model' },
    ],
    notes:
      'The free API is for non-commercial use only: under 10,000 calls a day, 5,000 an hour and 600 a minute. Commercial use needs a paid plan, served from customer-api.open-meteo.com with an apikey. Elevation is Copernicus GLO-90 data, which must be credited along with Open-Meteo; up to 100 points a request.',
    policy: 'https://open-meteo.com/en/terms',
    checked: '2026-12',
  },
  'terrain-tiles': {
    id: 'terrain-tiles',
    name: 'Terrain Tiles (elevation data)',
    commercial: 'yes',
    lightUseOnly: false,
    credits: [
      { text: '3DEP, GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey', href: 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md' },
      { text: 'ETOPO1 terrain data U.S. National Oceanic and Atmospheric Administration', href: 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md' },
    ],
    notes:
      'The open elevation tiles on AWS that valhalla_build_elevation downloads for a self-hosted Valhalla (about 1.6 TB for the world). Built from many national sources; these two credits cover the global ones. Regional sources (EU-DEM, Canada, Australia and others) ask for their own line: check the attribution list for the areas you serve.',
    policy: 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md',
    checked: '2026-12',
  },
  srtm: {
    id: 'srtm',
    name: 'SRTM (elevation data)',
    commercial: 'yes',
    lightUseOnly: false,
    credits: [{ text: 'SRTM data courtesy of the U.S. Geological Survey', href: 'https://www.usgs.gov/' }],
    notes:
      'NASA/USGS radar elevation, 30 m and 90 m, between 60° N and 56° S. No copyright is claimed in the United States, but copyright is asserted for copies distributed outside it, and the USGS asks for credit on redistribution, resale, presentation or publication.',
    policy: 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md',
    checked: '2026-12',
  },
  'self-hosted': {
    id: 'self-hosted',
    name: 'Your own servers',
    commercial: 'yes',
    lightUseOnly: false,
    credits: [OSM],
    notes: 'Open-source servers over OpenStreetMap data: only the data licence applies. Running them (machines, keeping the data fresh) is on you.',
    policy: 'https://www.openstreetmap.org/copyright',
    checked: '2026-12',
  },
};

/** What an app is, for deciding which providers it may use. */
export type Use = 'personal' | 'commercial';

export interface UseCheck {
  allowed: boolean;
  /** Why not, or a caution when allowed: shown to the developer, not the user. */
  reason?: string;
}

/**
 * May an app of this kind use the provider? `paidPlan` says the account is
 * on a plan that allows commercial use (Stadia, Open-Meteo). Light-use
 * servers are allowed with a caution: they are not built to carry a product.
 */
export function checkUse(id: ProviderId, use: Use, { paidPlan = false } = {}): UseCheck {
  const p = PROVIDERS[id];
  if (use === 'commercial') {
    if (p.commercial === 'no') return { allowed: false, reason: `${p.name} does not allow commercial use (${p.policy}).` };
    if (p.commercial === 'paid-plan' && !paidPlan) {
      return { allowed: false, reason: `${p.name} allows commercial use only on a paid plan; say the account has one (paidPlan) to use it.` };
    }
  }
  if (p.lightUseOnly) return { allowed: true, reason: `${p.name} is a shared server for light use only (${p.policy}).` };
  return { allowed: true };
}

/** Every credit the providers ask for, each once, in order. */
export function creditsFor(ids: Iterable<ProviderId>): Credit[] {
  const out: Credit[] = [];
  for (const id of ids) {
    for (const credit of PROVIDERS[id].credits) {
      if (!out.some((c) => c.text === credit.text)) out.push(credit);
    }
  }
  // OpenStreetMap last, as most providers write it.
  return [...out.filter((c) => c !== OSM), ...out.filter((c) => c === OSM)];
}

const escapeHtml = (s: string) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c] as string);

/** The credits as HTML links, for a map's attribution control. */
export const creditsHtml = (credits: readonly Credit[]): string =>
  credits.map((c) => `<a href="${escapeHtml(c.href)}">${escapeHtml(c.text)}</a>`).join(' ');

/** The credits as plain text, for an exported picture or a print. */
export const creditsText = (credits: readonly Credit[], separator = ' · '): string => credits.map((c) => c.text).join(separator);
