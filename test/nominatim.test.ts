import { describe, expect, it } from 'vitest';
import { HttpError, createNominatimClient } from '../src/nominatim.js';

/** A fake clock: sleep() advances time instantly and records the waits. */
function fakeClock() {
  let t = 1_000_000;
  const waits: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => {
      waits.push(ms);
      t += ms;
    },
    advance: (ms: number) => {
      t += ms;
    },
    waits,
  };
}

function fakeFetch(respond: (url: URL) => unknown, status = 200) {
  const calls: Array<{ url: URL; headers: Record<string, string> }> = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    return new Response(JSON.stringify(respond(url)), { status });
  }) as typeof fetch;
  return { fn, calls };
}

const LONDON = {
  lat: '51.5074',
  lon: '-0.1278',
  display_name: 'London, Greater London, England, United Kingdom',
  boundingbox: ['51.2867', '51.6919', '-0.5104', '0.3340'],
  address: { country_code: 'gb' },
};

describe('createNominatimClient', () => {
  it('maps search results to places', async () => {
    const clock = fakeClock();
    const { fn, calls } = fakeFetch(() => [LONDON]);
    const client = createNominatimClient({ fetch: fn, now: clock.now, sleep: clock.sleep, userAgent: 'topokit-test/0' });
    const [place] = await client.search('London');
    expect(place.lat).toBeCloseTo(51.5074);
    expect(place.lon).toBeCloseTo(-0.1278);
    expect(place.country).toBe('gb');
    expect(place.bbox).toEqual([-0.5104, 51.6919, 0.334, 51.2867]);
    expect(place.extent).toBeGreaterThan(50_000);
    const { url, headers } = calls[0];
    expect(url.pathname).toBe('/search');
    expect(url.searchParams.get('q')).toBe('London');
    expect(url.searchParams.get('format')).toBe('jsonv2');
    expect(url.searchParams.get('limit')).toBe('3');
    expect(headers['User-Agent']).toBe('topokit-test/0'); // Node, not a browser
  });

  it('spaces requests at least intervalMs apart', async () => {
    const clock = fakeClock();
    const { fn, calls } = fakeFetch(() => [LONDON]);
    const client = createNominatimClient({ fetch: fn, now: clock.now, sleep: clock.sleep });
    await Promise.all([client.search('a'), client.search('b'), client.search('c')]);
    expect(calls).toHaveLength(3);
    expect(clock.waits).toEqual([1100, 1100]); // the first goes at once
  });

  it('only waits for the part of the interval that has not passed', async () => {
    const clock = fakeClock();
    const { fn } = fakeFetch(() => [LONDON]);
    const client = createNominatimClient({ fetch: fn, now: clock.now, sleep: clock.sleep });
    await client.search('a');
    clock.advance(800);
    await client.search('b');
    expect(clock.waits).toEqual([300]);
  });

  it('answers repeats from the cache, including identical requests already queued', async () => {
    const clock = fakeClock();
    const { fn, calls } = fakeFetch(() => [LONDON]);
    const client = createNominatimClient({ fetch: fn, now: clock.now, sleep: clock.sleep });
    await Promise.all([client.search('London'), client.search('london ')]);
    await client.search('LONDON');
    expect(calls).toHaveLength(1);
  });

  it('restricts to a viewbox when given one', async () => {
    const clock = fakeClock();
    const { fn, calls } = fakeFetch(() => []);
    const client = createNominatimClient({ fetch: fn, now: clock.now, sleep: clock.sleep });
    await client.search('cafe', { viewbox: [-0.2, 51.6, 0, 51.4], limit: 1 });
    expect(calls[0].url.searchParams.get('viewbox')).toBe('-0.2,51.6,0,51.4');
    expect(calls[0].url.searchParams.get('bounded')).toBe('1');
    expect(calls[0].url.searchParams.get('limit')).toBe('1');
  });

  it('reverse-geocodes to a short address and shares the queue', async () => {
    const clock = fakeClock();
    const { fn, calls } = fakeFetch((url) =>
      url.pathname === '/reverse'
        ? {
            lat: '51.5007',
            lon: '-0.1246',
            display_name: 'Big Ben, …',
            name: 'Big Ben',
            address: { road: 'Bridge Street', city_district: 'Westminster', city: 'London', country_code: 'gb' },
          }
        : [LONDON],
    );
    const client = createNominatimClient({ fetch: fn, now: clock.now, sleep: clock.sleep });
    const [, addr] = await Promise.all([client.search('London'), client.reverse(51.5007, -0.1246)]);
    expect(addr).toEqual({ address: 'Big Ben, Bridge Street, Westminster, London', place: 'Westminster', town: 'London', country: 'gb' });
    expect(calls[1].url.searchParams.get('zoom')).toBe('17');
    expect(clock.waits).toEqual([1100]);
  });

  it('rejects on HTTP errors without blocking later requests', async () => {
    const clock = fakeClock();
    let fail = true;
    const fn = (async () => {
      if (fail) {
        fail = false;
        return new Response('busy', { status: 429 });
      }
      return new Response(JSON.stringify([LONDON]));
    }) as typeof fetch;
    const client = createNominatimClient({ fetch: fn, now: clock.now, sleep: clock.sleep });
    const err = await client.search('x').catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err.message).toBe('Nominatim search failed (HTTP 429)');
    expect(err.status).toBe(429);
    await expect(client.search('x')).resolves.toHaveLength(1); // errors are not cached
  });

  it('uses a custom base URL', async () => {
    const clock = fakeClock();
    const { fn, calls } = fakeFetch(() => []);
    const client = createNominatimClient({ baseUrl: 'https://geo.example.org/', fetch: fn, now: clock.now, sleep: clock.sleep });
    await client.search('x');
    expect(calls[0].url.origin + calls[0].url.pathname).toBe('https://geo.example.org/search');
  });
});
