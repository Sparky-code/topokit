import { describe, expect, it } from 'vitest';
import { costingFor } from '../src/routing.js';
import { PROVIDERS } from '../src/providers.js';
import { createGeoServices, geoConfigFromEnv, type GeoServicesConfig } from '../src/services.js';
import { encodePolyline } from '../src/formats.js';
import { fakeFetch, type Call } from './service.js';

const SHAPE = encodePolyline([[46.02, 7.75], [46.03, 7.76]], 6);
const trip = { json: { trip: { legs: [{ shape: SHAPE }] } } };
const STOPS: Array<[number, number]> = [[46.02, 7.75], [46.03, 7.76]];

/** Answer every request the same way unless `by` says otherwise for a host. */
function servers(by: Record<string, (call: Call) => { status?: number; json: unknown }> = {}) {
  return fakeFetch((call) => {
    const answer = by[call.url.host];
    if (answer) return answer(call);
    if (call.url.pathname.includes('elevation') || call.url.pathname.endsWith('/height')) return { json: { height: call.body?.shape.map(() => 1000) } };
    if (call.url.pathname.includes('search') || call.url.pathname.includes('reverse')) {
      return call.url.host === 'nominatim.openstreetmap.org'
        ? { json: [{ lat: '46', lon: '7', display_name: 'Nominatim place' }] }
        : { json: { features: [{ geometry: { coordinates: [7, 46] }, properties: { label: `${call.url.host} place` } }] } };
    }
    return trip;
  });
}

const make = (config: GeoServicesConfig, fetch: typeof globalThis.fetch) => createGeoServices({ onFallback: () => {}, ...config, fetch });

describe('createGeoServices', () => {
  it('uses the public servers with no setup', async () => {
    const { fn, where } = servers();
    const geo = make({}, fn);
    await geo.routing.route(STOPS, costingFor('walk'));
    await geo.places.search('Zermatt');
    expect(where()).toEqual(['valhalla1.openstreetmap.de/route', 'nominatim.openstreetmap.org/search']);
    expect(geo.providers).toEqual({ routing: ['fossgis-valhalla'], places: ['nominatim'], elevation: ['fossgis-valhalla', 'open-meteo'] });
    expect(geo.cautions.length).toBe(2); // both are light-use servers
    expect(geo.attribution).toContain('© OpenStreetMap contributors');
  });

  it('asks your own servers first, then Stadia, then the public ones', async () => {
    const { fn, where, calls } = servers();
    const geo = make(
      {
        selfHosted: { valhalla: 'https://valhalla.example.org', pelias: 'https://pelias.example.org/v1', headers: { Authorization: 'Bearer t' } },
        stadia: { apiKey: 'k' },
      },
      fn,
    );
    expect(geo.providers.routing).toEqual(['self-hosted', 'stadia', 'fossgis-valhalla']);
    expect(geo.providers.places).toEqual(['self-hosted', 'stadia', 'nominatim']);
    await geo.routing.match(STOPS, costingFor('ride'));
    const [hit] = await geo.places.search('x');
    expect(where()).toEqual(['valhalla.example.org/trace_route', 'pelias.example.org/v1/search']);
    expect(hit.name).toBe('pelias.example.org place');
    expect(calls.every((c) => c.headers.Authorization === 'Bearer t')).toBe(true);
    expect(calls.some((c) => c.url.searchParams.has('api_key'))).toBe(false); // the Stadia key stays with Stadia
  });

  it('moves a refused service to the next server for good, and an unavailable request just once', async () => {
    let stadiaDown = true;
    const { fn, where } = servers({
      'api.stadiamaps.com': (call) =>
        call.url.pathname === '/map_match/v1' ? { status: 403, json: { error: 'Not in your plan' } } : stadiaDown ? { status: 503, json: {} } : trip,
    });
    const events: string[] = [];
    const geo = createGeoServices({ stadia: { apiKey: 'k' }, fetch: fn, onFallback: (e) => events.push(`${e.from}:${e.service}:${e.reason}`) });
    await geo.routing.match(STOPS, costingFor('walk'));
    await geo.routing.match(STOPS, costingFor('walk'));
    await geo.routing.route(STOPS, costingFor('walk'));
    stadiaDown = false;
    await geo.routing.route(STOPS, costingFor('walk'));
    expect(where()).toEqual([
      'api.stadiamaps.com/map_match/v1',
      'valhalla1.openstreetmap.de/trace_route',
      'valhalla1.openstreetmap.de/trace_route', // refused: not asked again
      'api.stadiamaps.com/route/v1',
      'valhalla1.openstreetmap.de/route',
      'api.stadiamaps.com/route/v1', // unavailable once: asked again next time
    ]);
    expect(events).toEqual(['stadia:match:refused', 'stadia:route:unavailable']);
    expect(geo.serves('stadia', 'match')).toBe(false);
    expect(geo.serves('stadia', 'route')).toBe(true);
  });

  it('does not ask elsewhere when the answer is that there is no route', async () => {
    const { fn, calls } = servers({ 'api.stadiamaps.com': () => ({ status: 400, json: { error: 'No path could be found for input' } }) });
    const geo = make({ stadia: { apiKey: 'k' } }, fn);
    await expect(geo.routing.route(STOPS, costingFor('walk'))).rejects.toMatchObject({ status: 400 });
    expect(calls).toHaveLength(1);
  });

  it('keeps a commercial app to providers whose terms allow it', async () => {
    const { fn, where } = servers();
    const geo = make({ use: 'commercial', stadia: { apiKey: 'k' } }, fn);
    expect(geo.providers.routing).toEqual(['fossgis-valhalla']);
    expect(geo.providers.elevation).toEqual(['fossgis-valhalla']); // no free Open-Meteo
    expect(geo.cautions.join(' ')).toMatch(/Stadia Maps allows commercial use only on a paid plan/);

    const paid = make({ use: 'commercial', stadia: { apiKey: 'k', paidPlan: true }, openMeteo: { apiKey: 'm' }, publicServers: false }, fn);
    expect(paid.providers).toEqual({ routing: ['stadia'], places: ['stadia'], elevation: ['stadia', 'open-meteo'] });
    await paid.places.reverse(46, 7);
    expect(where().pop()).toBe('api.stadiamaps.com/geocoding/v1/reverse');
  });

  it('rejects clearly when nothing is set up for a service', async () => {
    const geo = make({ publicServers: false }, servers().fn);
    await expect(geo.places.search('x')).rejects.toThrow('No server is set up, or allowed for personal use, for search');
  });

  it('falls back to Open-Meteo when the routing servers have no heights', async () => {
    const { fn, where } = servers({
      'valhalla1.openstreetmap.de': () => ({ json: { height: [null, null] } }),
      'api.open-meteo.com': () => ({ json: { elevation: [1600, 1610] } }),
    });
    const geo = make({}, fn);
    expect(await geo.elevation(STOPS)).toEqual([1600, 1610]);
    expect(where()).toEqual(['valhalla1.openstreetmap.de/height', 'api.open-meteo.com/v1/elevation']);
    expect(geo.credits.map((c) => c.text)).toContain('Copernicus GLO-90');
  });
});

describe('self-hosted elevation', () => {
  it('asks your Open Topo Data server first, and credits your data', async () => {
    const { fn, where, calls } = servers({
      'elevation.example.org': (call) => ({ json: { status: 'OK', results: call.url.searchParams.get('locations')!.split('|').map(() => ({ elevation: 1234 })) } }),
    });
    const geo = make(
      {
        selfHosted: { valhalla: 'https://valhalla.example.org', elevation: { url: 'https://elevation.example.org/', dataset: 'srtm90m' }, credits: PROVIDERS.srtm.credits },
        publicServers: false,
        openMeteo: false,
      },
      fn,
    );
    expect(await geo.elevation(STOPS)).toEqual([1234, 1234]);
    expect(where()).toEqual(['elevation.example.org/v1/srtm90m']);
    expect(calls[0].url.searchParams.get('locations')).toBe('46.020000,7.750000|46.030000,7.760000');
    expect(geo.providers.elevation).toEqual(['self-hosted', 'self-hosted']);
    expect(geo.credits.map((c) => c.text)).toEqual(['SRTM data courtesy of the U.S. Geological Survey', '© OpenStreetMap contributors']);
  });

  it('falls through to the routing server when your elevation server has no data there', async () => {
    const { fn, where } = servers({ 'elevation.example.org': () => ({ json: { status: 'OK', results: [{ elevation: null }, { elevation: null }] } }) });
    const geo = make({ selfHosted: { valhalla: 'https://valhalla.example.org', elevation: { url: 'https://elevation.example.org', dataset: 'srtm30m' } } }, fn);
    expect(await geo.elevation(STOPS)).toEqual([1000, 1000]);
    expect(where()).toEqual(['elevation.example.org/v1/srtm30m', 'valhalla.example.org/height']);
  });
});

describe('geoConfigFromEnv', () => {
  it('reads the setup from environment variables', () => {
    expect(
      geoConfigFromEnv({
        GEO_USE: 'commercial',
        VALHALLA_URL: 'https://valhalla.example.org',
        ELEVATION_URL: 'https://elevation.example.org',
        STADIA_API_KEY: 'k',
        STADIA_PAID_PLAN: '1',
        GEO_PUBLIC_SERVERS: '0',
        OPEN_METEO: '0',
      }),
    ).toEqual({
      use: 'commercial',
      selfHosted: { valhalla: 'https://valhalla.example.org', elevation: { url: 'https://elevation.example.org', dataset: 'srtm90m' } },
      stadia: { apiKey: 'k', domain: false, paidPlan: true },
      publicServers: false,
      openMeteo: false,
    });
    expect(geoConfigFromEnv({})).toEqual({ use: 'personal', selfHosted: null, stadia: null, publicServers: true, openMeteo: true });
  });
});
