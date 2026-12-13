import { describe, expect, it } from 'vitest';
import { decodePolyline6, encodePolyline } from '../src/formats.js';
import { HttpError, STADIA_PATHS, createValhallaClient, isRefusal, type LatLon } from '../src/valhalla.js';
import { fakeFetch } from './service.js';

const A: LatLon = [50, 14];
const B: LatLon = [50.001, 14.001];
const C: LatLon = [50.002, 14.001];
const shape = (...points: LatLon[]) => encodePolyline(points, 6);
const trip = (...legs: string[]) => ({ json: { trip: { legs: legs.map((s) => ({ shape: s })) } } });

describe('createValhallaClient', () => {
  it('asks the public server by default, with stock Valhalla paths', async () => {
    const { fn, calls, where } = fakeFetch(({ url }) => (url.pathname === '/height' ? { json: { height: [200, 201] } } : trip(shape(A, B))));
    const valhalla = createValhallaClient({ fetch: fn, userAgent: 'topokit-test/0' });
    await valhalla.route([A, B], { costing: 'pedestrian' });
    await valhalla.match([A, B], { costing: 'pedestrian' });
    await valhalla.height([A, B]);
    expect(where()).toEqual([
      'valhalla1.openstreetmap.de/route',
      'valhalla1.openstreetmap.de/trace_route',
      'valhalla1.openstreetmap.de/height',
    ]);
    expect(calls.every((c) => c.method === 'POST' && c.headers['User-Agent'] === 'topokit-test/0')).toBe(true);
    expect(calls.some((c) => c.url.searchParams.has('api_key'))).toBe(false);
  });

  it("uses Stadia's paths and key when the address is Stadia's", async () => {
    const { fn, calls, where } = fakeFetch(({ url }) => (url.pathname === '/elevation/v1' ? { json: { height: [200, 201] } } : trip(shape(A, B))));
    const valhalla = createValhallaClient({ baseUrl: 'https://api.stadiamaps.com/', apiKey: 'k1', fetch: fn });
    await valhalla.route([A, B], { costing: 'bicycle' });
    await valhalla.match([A, B], { costing: 'pedestrian' });
    await valhalla.height([A, B]);
    expect(where()).toEqual(['api.stadiamaps.com/route/v1', 'api.stadiamaps.com/map_match/v1', 'api.stadiamaps.com/elevation/v1']);
    expect(calls.every((c) => c.url.searchParams.get('api_key') === 'k1')).toBe(true);
  });

  it('takes paths for your own server', async () => {
    const { fn, where } = fakeFetch(() => trip(shape(A, B)));
    const valhalla = createValhallaClient({ baseUrl: 'https://maps.example.org/valhalla', paths: { route: '/v2/route' }, fetch: fn });
    await valhalla.route([A, B], { costing: 'auto' });
    await valhalla.match([A, B], { costing: 'auto' });
    expect(where()).toEqual(['maps.example.org/valhalla/v2/route', 'maps.example.org/valhalla/trace_route']);
    expect(STADIA_PATHS.match).toBe('/map_match/v1');
  });

  it('sends a route request and returns legs and the joined path', async () => {
    const { fn, calls } = fakeFetch(() => trip(shape(A, B), shape(B, C)));
    const valhalla = createValhallaClient({ fetch: fn });
    const out = await valhalla.route([A, { lat: B[0], lon: B[1], type: 'break_through', radius: 200 }, C], {
      costing: 'pedestrian',
      costing_options: { pedestrian: { max_hiking_difficulty: 6 } },
    });
    expect(calls[0].body).toEqual({
      costing: 'pedestrian',
      costing_options: { pedestrian: { max_hiking_difficulty: 6 } },
      directions_type: 'none',
      locations: [
        { lat: 50, lon: 14 },
        { lat: 50.001, lon: 14.001, type: 'break_through', radius: 200 },
        { lat: 50.002, lon: 14.001 },
      ],
    });
    expect(out.legs).toEqual([decodePolyline6(shape(A, B)), decodePolyline6(shape(B, C))]);
    expect(out.path).toEqual([A, B, C]);
  });

  it('sends a match request with map_snap unless told otherwise', async () => {
    const { fn, calls } = fakeFetch(() => trip(shape(A, B)));
    const valhalla = createValhallaClient({ fetch: fn });
    await valhalla.match([A, B], { costing: 'pedestrian', trace_options: { search_radius: 60 } });
    await valhalla.match([A, B], { costing: 'pedestrian', shape_match: 'walk_or_snap' });
    expect(calls[0].body).toEqual({
      costing: 'pedestrian',
      trace_options: { search_radius: 60 },
      directions_type: 'none',
      shape_match: 'map_snap',
      shape: [{ lat: 50, lon: 14 }, { lat: 50.001, lon: 14.001 }],
    });
    expect(calls[1].body.shape_match).toBe('walk_or_snap');
  });

  it('rejects an answer with no usable line', async () => {
    const valhalla = createValhallaClient({ fetch: fakeFetch(() => trip(shape(A))).fn });
    await expect(valhalla.route([A, B], { costing: 'auto' })).rejects.toThrow('Unexpected Valhalla response');
    await expect(valhalla.match([A, B], { costing: 'auto' })).rejects.toThrow('No matching path');
    const empty = createValhallaClient({ fetch: fakeFetch(() => ({ json: { trip: {} } })).fn });
    await expect(empty.route([A, B], { costing: 'auto' })).rejects.toThrow('Unexpected Valhalla response');
  });

  it('splits long elevation requests and keeps heights in order', async () => {
    const points: LatLon[] = Array.from({ length: 5 }, (_, i) => [i, 14]);
    const { fn, calls } = fakeFetch(({ body }) => ({ json: { height: body.shape.map((p: { lat: number }) => (p.lat === 2 ? null : p.lat * 100)) } }));
    const valhalla = createValhallaClient({ fetch: fn, maxHeightPoints: 2 });
    const heights = await valhalla.height(points);
    expect(calls.map((c) => c.body.shape.length)).toEqual([2, 2, 1]);
    expect(calls[0].body.range).toBe(false);
    expect(heights).toEqual([0, 100, null, 300, 400]);
  });

  it('reports server errors with their status and message', async () => {
    const valhalla = createValhallaClient({
      fetch: fakeFetch(({ url }) =>
        url.pathname === '/route' ? { status: 400, json: { error: 'No path could be found for input' } } : { status: 403, json: { error: 'Not in your plan' } },
      ).fn,
    });
    const notFound = await valhalla.route([A, B], { costing: 'auto' }).catch((e) => e);
    expect(notFound).toBeInstanceOf(HttpError);
    expect(notFound.status).toBe(400);
    expect(notFound.message).toBe('Valhalla route failed: No path could be found for input (HTTP 400)');
    expect(isRefusal(notFound)).toBe(false);

    const refused = await valhalla.match([A, B], { costing: 'auto' }).catch((e) => e);
    expect(refused.status).toBe(403);
    expect(isRefusal(refused)).toBe(true);
  });
});
