import { describe, expect, it } from 'vitest';
import { addressOf, createPeliasClient, isRefusal, placeOf } from '../src/pelias.js';
import { fakeFetch } from './service.js';

const CHARLES = {
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [14.4114, 50.0865] },
  bbox: [14.409, 50.0858, 14.4138, 50.0872],
  properties: { layer: 'venue', name: 'Charles Bridge', label: 'Charles Bridge, Prague, Czechia', country_code: 'CZ', locality: 'Prague' },
};

describe('createPeliasClient', () => {
  it("asks Stadia by default and answers with the Nominatim client's shapes", async () => {
    const { fn, calls } = fakeFetch(() => ({ json: { features: [CHARLES, { geometry: { coordinates: [14.5, 50.1] }, properties: { label: 'A point' } }] } }));
    const geo = createPeliasClient({ apiKey: 'k4', fetch: fn });
    const hits = await geo.search('Charles Bridge', { viewbox: [14.2, 50.2, 14.7, 49.9] });

    const { url } = calls[0];
    expect(url.host + url.pathname).toBe('api.stadiamaps.com/geocoding/v1/search');
    expect(
      ['text', 'size', 'lang', 'api_key', 'boundary.rect.min_lon', 'boundary.rect.max_lon', 'boundary.rect.min_lat', 'boundary.rect.max_lat'].map((k) =>
        url.searchParams.get(k),
      ),
    ).toEqual(['Charles Bridge', '3', 'en', 'k4', '14.2', '14.7', '49.9', '50.2']);
    expect(hits[0]).toMatchObject({ lat: 50.0865, lon: 14.4114, name: 'Charles Bridge, Prague, Czechia', country: 'cz' });
    expect(hits[0].bbox).toEqual([14.409, 50.0872, 14.4138, 50.0858]); // west, north, east, south
    expect(hits[0].extent).toBeGreaterThan(300);
    expect(hits[0].extent).toBeLessThan(450);
    expect([hits[1].extent, hits[1].bbox, hits[1].country]).toEqual([0, null, null]);
  });

  it('answers repeats from memory', async () => {
    const { fn, calls } = fakeFetch(() => ({ json: { features: [CHARLES] } }));
    const geo = createPeliasClient({ fetch: fn });
    await Promise.all([geo.search('Charles Bridge'), geo.search('charles bridge ')]);
    await geo.reverse(50.08651, 14.41141);
    await geo.reverse(50.08649, 14.41139);
    expect(calls).toHaveLength(2);
  });

  it('takes the address of your own server', async () => {
    const { fn, calls } = fakeFetch(() => ({ json: { features: [] } }));
    const geo = createPeliasClient({ baseUrl: 'https://pelias.example.org/v1/', fetch: fn, userAgent: 'topokit-test/0' });
    await geo.search('x', { limit: 1 });
    expect(calls[0].url.host + calls[0].url.pathname).toBe('pelias.example.org/v1/search');
    expect(calls[0].url.searchParams.get('size')).toBe('1');
    expect(calls[0].url.searchParams.has('api_key')).toBe(false);
    expect(calls[0].headers['User-Agent']).toBe('topokit-test/0');
  });

  it('reverse asks for the street first and the district when there is none', async () => {
    const { fn, calls } = fakeFetch(({ url }) =>
      url.searchParams.get('layers') === 'coarse'
        ? { json: { features: [{ properties: { layer: 'locality', name: 'Zermatt', locality: 'Zermatt', region: 'Valais', country_code: 'CH' } }] } }
        : { json: { features: [] } },
    );
    const geo = createPeliasClient({ fetch: fn });
    const found = await geo.reverse(45.98, 7.66);
    expect(calls.map((c) => c.url.pathname)).toEqual(['/geocoding/v1/reverse', '/geocoding/v1/reverse']);
    expect(calls.map((c) => c.url.searchParams.get('layers'))).toEqual(['address,street', 'coarse']);
    expect(calls[0].url.searchParams.get('point.lat')).toBe('45.98');
    expect(found).toEqual({ address: 'Zermatt, Valais', place: 'Zermatt', town: 'Zermatt', country: 'ch' });
  });

  it('rejects a refusal so the app can ask another server, and does not remember it', async () => {
    let refuse = true;
    const { fn } = fakeFetch(() => (refuse ? { status: 401, json: { error: 'No valid authentication provided.' } } : { json: { features: [CHARLES] } }));
    const geo = createPeliasClient({ fetch: fn });
    const err = await geo.search('x').catch((e) => e);
    expect(isRefusal(err)).toBe(true);
    expect(err.message).toBe('Pelias search failed: No valid authentication provided. (HTTP 401)');
    refuse = false;
    await expect(geo.search('x')).resolves.toHaveLength(1);
  });
});

describe('addressOf', () => {
  it('reads a Pelias feature the way the Nominatim client reads an address', () => {
    expect(
      addressOf({
        properties: { layer: 'address', name: 'Karlova 12', housenumber: '12', street: 'Karlova', neighbourhood: 'Staré Město', locality: 'Prague', region: 'Prague', country_code: 'CZ' },
      }),
    ).toEqual({ address: '12 Karlova, Staré Město, Prague', place: 'Staré Město', town: 'Prague', country: 'cz' });
    expect(addressOf({ properties: { layer: 'street', name: 'Karlova', locality: 'Prague' } }).address).toBe('Karlova, Prague');
    expect(addressOf({ properties: { layer: 'locality', name: 'Zermatt', locality: 'Zermatt', county: 'Visp', region: 'Valais' } }).address).toBe('Zermatt, Visp');
    expect(addressOf(undefined)).toEqual({ address: null, place: null, town: null, country: null });
    expect(placeOf(CHARLES).lat).toBe(50.0865);
  });
});
