import { describe, expect, it } from 'vitest';
import { HttpError } from '../src/http.js';
import { TRAVEL_MODES, costingFor, routeStops, type Leg, type Router } from '../src/routing.js';
import type { LatLon, ValhallaLocation } from '../src/valhalla.js';

const P: LatLon[] = Array.from({ length: 6 }, (_, i) => [46 + i / 100, 7]);

/** A router that draws each leg through its midpoint, and fails where told. */
function fakeRouter(fail: (locations: ValhallaLocation[]) => unknown = () => null) {
  const calls: ValhallaLocation[][] = [];
  const router: Router = {
    async route(locations) {
      const locs = locations as ValhallaLocation[];
      calls.push(locs);
      const err = fail(locs);
      if (err) throw err;
      const legs = locs.slice(1).map((b, k): LatLon[] => {
        const a = locs[k];
        return [[a.lat, a.lon], [(a.lat + b.lat) / 2, 7.001], [b.lat, b.lon]];
      });
      return { legs, path: legs.flat() };
    },
  };
  return { router, calls };
}
const noPath = new HttpError('No path could be found for input (HTTP 400)', 400);
const touches = (locs: ValhallaLocation[], i: number) => locs.some((l) => l.lat === P[i][0] && !l.radius);

describe('travel modes', () => {
  it('maps modes to Valhalla options, as copies', () => {
    expect(costingFor('hike')).toEqual({ costing: 'pedestrian', costing_options: { pedestrian: { max_hiking_difficulty: 6 } } });
    expect(costingFor('road-ride')).toEqual({ costing: 'bicycle', costing_options: { bicycle: { bicycle_type: 'Road' } } });
    const mine = costingFor('hike');
    (mine.costing_options as any).pedestrian.max_hiking_difficulty = 1;
    expect((TRAVEL_MODES.hike.costing_options as any).pedestrian.max_hiking_difficulty).toBe(6);
  });
});

describe('routeStops', () => {
  it('routes every leg in one request when it can', async () => {
    const { router, calls } = fakeRouter();
    const legs = await routeStops(router, P, { mode: 'walk' });
    expect(calls).toHaveLength(1);
    expect(calls[0].every((l) => l.type === 'break')).toBe(true);
    expect(legs).toHaveLength(5);
    expect(legs.every((l) => !l.failed && !l.straight && l.coords.length === 3)).toBe(true);
  });

  it('splits requests at the server limit, spaced out', async () => {
    const { router, calls } = fakeRouter();
    const waits: number[] = [];
    await routeStops(router, P, { mode: 'drive', maxStops: 3, spacingMs: 1100, sleep: async (ms) => void waits.push(ms) });
    expect(calls.map((c) => c.length)).toEqual([3, 3, 2]);
    expect(waits).toEqual([1100, 1100]);
  });

  it('draws asked-for straight legs without routing them, and keeps shaping points', async () => {
    const { router, calls } = fakeRouter();
    const legs = await routeStops(router, P, { mode: 'run', straight: [false, false, true], through: [false, true] });
    expect(legs[2]).toEqual({ coords: [P[2], P[3]], straight: true, failed: false });
    expect(calls).toHaveLength(2);
    expect(calls[0].map((l) => l.type)).toEqual(['break', 'break_through', 'break']);
  });

  it('narrows down to the leg that cannot be routed, tries a wider search, then draws it straight', async () => {
    // Stop 3 has no road near it unless searched widely... and not even then.
    const { router, calls } = fakeRouter((locs) => (touches(locs, 3) || locs.some((l) => l.radius) ? noPath : null));
    const legs = await routeStops(router, P, { mode: 'walk' });
    expect(legs.map((l) => l.failed)).toEqual([false, false, true, true, false]);
    expect(legs[2]).toMatchObject({ straight: true, coords: [P[2], P[3]], error: expect.stringContaining('No path') });
    expect(legs[2].retry).toBeUndefined();
    expect(calls.filter((c) => c[0].radius === 200)).toHaveLength(2); // one wider search per failed leg
  });

  it('caches sections, and only asks for what changed', async () => {
    const cache = new Map<string, Leg[]>();
    const first = fakeRouter();
    await routeStops(first.router, P, { mode: 'walk', cache, through: [false, false, true] });
    expect(cache.size).toBe(4); // legs 1-2 share a section (stop 2 is a shaping point)

    const moved = P.map((p, i): LatLon => (i === 5 ? [p[0] + 0.001, p[1]] : p));
    const second = fakeRouter();
    const legs = await routeStops(second.router, moved, { mode: 'walk', cache, through: [false, false, true] });
    expect(second.calls).toEqual([[expect.objectContaining({ lat: P[4][0] }), expect.objectContaining({ lat: moved[5][0] })]]);
    expect(legs).toHaveLength(5);

    // Another mode is another route.
    const third = fakeRouter();
    await routeStops(third.router, P, { mode: 'ride', cache, through: [false, false, true] });
    expect(third.calls).toHaveLength(1);
  });

  it('remembers legs with no path only when asked, and never a server fault', async () => {
    const cache = new Map<string, Leg[]>();
    await routeStops(fakeRouter(() => noPath).router, P.slice(0, 2), { mode: 'walk', cache });
    expect(cache.size).toBe(0);
    await routeStops(fakeRouter(() => noPath).router, P.slice(0, 2), { mode: 'walk', cache, rememberFailures: true });
    expect([...cache.values()][0][0].failed).toBe(true);

    const down = fakeRouter(() => new HttpError('busy', 503));
    const other = new Map<string, Leg[]>();
    const legs = await routeStops(down.router, P, { mode: 'walk', cache: other, rememberFailures: true });
    expect(legs.every((l) => l.failed && l.retry)).toBe(true);
    expect(down.calls).toHaveLength(1); // no point asking leg by leg
    expect(other.size).toBe(0);
  });

  it('takes an async cache and a custom key (a database table)', async () => {
    const table = new Map<string, Leg[]>();
    const cache = { get: async (k: string) => table.get(k), set: async (k: string, v: Leg[]) => void table.set(k, v) };
    const cacheKey = ({ points }: { points: LatLon[] }) => `WALKING|${points.map((p) => p.join(',')).join('|')}`;
    await routeStops(fakeRouter().router, P.slice(0, 3), { mode: 'walk', cache, cacheKey });
    expect([...table.keys()]).toEqual(['WALKING|46,7|46.01,7', 'WALKING|46.01,7|46.02,7']);
    const again = fakeRouter();
    await routeStops(again.router, P.slice(0, 3), { mode: 'walk', cache, cacheKey });
    expect(again.calls).toHaveLength(0);
  });

  it('asks for at most `budget` new legs, leaving the rest pending for later', async () => {
    const cache = new Map<string, Leg[]>();
    const first = fakeRouter();
    const legs = await routeStops(first.router, P, { mode: 'walk', cache, budget: 2 });
    expect(legs.map((l) => Boolean(l.pending))).toEqual([false, false, true, true, true]);
    expect(legs[2]).toMatchObject({ straight: true, failed: false, coords: [P[2], P[3]] });
    expect(cache.size).toBe(2);
    const second = fakeRouter();
    const rest = await routeStops(second.router, P, { mode: 'walk', cache, budget: 2 });
    expect(rest.filter((l) => l.pending)).toHaveLength(1); // two more routed; the cached two are free
    expect(second.calls).toEqual([expect.any(Array)]);
    expect(second.calls[0]).toHaveLength(3);
  });
});
