import { describe, expect, it } from 'vitest';
import { createOpenMeteoClient, createOpenTopoDataClient, elevationGain, fillElevation, heightAt, samplePath } from '../src/elevation.js';
import { north } from './helpers.js';
import { fakeFetch } from './service.js';

describe('samplePath, elevationGain, fillElevation', () => {
  // Ported from Photo Route's test/core.test.js.
  it('samples a route evenly and adds up the climb', () => {
    const sample = samplePath([[north(0), north(1)]]);
    expect(sample.coords.length).toBeGreaterThanOrEqual(40);
    expect(sample.dist[sample.dist.length - 1]).toBeCloseTo(sample.total, 6);
    const heights = sample.dist.map((d) => 100 + d / 20); // a steady 5% climb: 50 m over 1 km
    expect(Math.abs(elevationGain(heights).gain - 50)).toBeLessThan(3);
    expect(heightAt({ dist: sample.dist, heights }, sample.total / 2)).toBeCloseTo(100 + sample.total / 40, 6);
    const noisy = Array.from({ length: 200 }, (_, i) => 100 + (i % 2)); // 1 m jitter on flat ground
    expect(elevationGain(noisy).gain).toBe(0);
  });

  it('carries legs on from each other', () => {
    const sample = samplePath([[north(0), north(0.5)], [north(0.5), north(1)]], 10);
    expect(sample.coords).toHaveLength(11);
    expect(sample.dist[5]).toBeCloseTo(sample.total / 2, 6);
  });

  it('fills gaps with the nearest known height', () => {
    expect(fillElevation([null, 5, null, 7])).toEqual([5, 5, 5, 7]);
    expect(fillElevation([null, null])).toBeNull();
  });
});

describe('createOpenMeteoClient', () => {
  it('asks the free API in batches of 100 and thins long lines', async () => {
    const { fn, calls } = fakeFetch(({ url }) => ({ json: { elevation: url.searchParams.get('latitude')!.split(',').map(Number) } }));
    const meteo = createOpenMeteoClient({ fetch: fn, maxSamples: 150 });
    const points = Array.from({ length: 300 }, (_, i) => [i / 100, 0] as [number, number]);
    const heights = await meteo.height(points);
    expect(calls.map((c) => c.url.host + c.url.pathname)).toEqual(['api.open-meteo.com/v1/elevation', 'api.open-meteo.com/v1/elevation']);
    expect(calls.map((c) => c.url.searchParams.get('latitude')!.split(',').length)).toEqual([100, 51]); // every 2nd point and the last
    expect(heights).toHaveLength(300);
    expect(heights[0]).toBe(0);
    expect(heights[1]).toBe(0); // the sample before it
    expect(heights[299]).toBe(2.99);
  });

  it('uses the paid address and apikey with a key', async () => {
    const { fn, calls } = fakeFetch(() => ({ json: { elevation: [1] } }));
    await createOpenMeteoClient({ fetch: fn, apiKey: 'paid' }).height([[46, 7]]);
    expect(calls[0].url.host).toBe('customer-api.open-meteo.com');
    expect(calls[0].url.searchParams.get('apikey')).toBe('paid');
    expect(calls[0].url.searchParams.has('api_key')).toBe(false);
  });
});

describe('createOpenTopoDataClient', () => {
  it('asks your server in batches, null where it has no data', async () => {
    const { fn, calls } = fakeFetch(({ url }) => ({
      json: { status: 'OK', results: url.searchParams.get('locations')!.split('|').map((p) => ({ elevation: p.startsWith('0.') ? null : 500 })) },
    }));
    const otd = createOpenTopoDataClient({ fetch: fn, baseUrl: 'https://elevation.example.org/', dataset: 'eudem25m', maxPerRequest: 2 });
    expect(await otd.height([[0.5, 7], [46, 7], [47, 7]])).toEqual([null, 500, 500]);
    expect(calls.map((c) => c.url.pathname)).toEqual(['/v1/eudem25m', '/v1/eudem25m']);
  });
});
