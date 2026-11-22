// Cases ported from route test/core.test.js.
import { describe, expect, it } from 'vitest';
import { buildStops, insertIndexForTime, photoBudget, thinPhotos, type ThinnablePhoto } from '../src/photos.js';
import { min, north } from './helpers.js';

describe('buildStops', () => {
  it('merges photos taken at the same spot into one stop spanning their times', () => {
    const stops = buildStops([
      { id: 1, lat: 51.5, lon: -0.12, time: min(0) },
      { id: 2, lat: 51.50005, lon: -0.12, time: min(3) }, // about 6 m away
      { id: 3, lat: 51.51, lon: -0.12, time: min(10) },
      { id: 4, lat: null, lon: null, time: min(11) }, // no location: skipped
    ]);
    expect(stops).toHaveLength(2);
    expect(stops[0].pointIds).toEqual([1, 2]);
    expect(stops[0].key).toBe(1);
    expect(stops[0].arrive).toBe(min(0));
    expect(stops[0].depart).toBe(min(3));
    expect(stops[0].through).toBe(false);
  });

  it('marks a stop made only of pass-through points', () => {
    const stops = buildStops(
      [
        { id: 1, kind: 'photo', lat: 51.5, lon: -0.12, time: min(0) },
        { id: 2, kind: 'shape', lat: 51.505, lon: -0.12, time: null },
        { id: 3, kind: 'manual', lat: 51.51, lon: -0.12, time: null },
      ],
      { isThrough: (p) => p.kind === 'shape' },
    );
    expect(stops.map((s) => s.through)).toEqual([false, true, false]);
  });

  it('infers the stop key and id types from the points (checked by tsc)', () => {
    const stops = buildStops([{ id: 'a', lat: 51.5, lon: -0.12, time: min(0) }]);
    const key: string = stops[0].key;
    const ids: string[] = stops[0].pointIds;
    expect([key, ids]).toEqual(['a', ['a']]);
  });

  it('respects a custom radius', () => {
    const points = [
      { id: 'a', lat: north(0)[0], lon: -0.12, time: min(0) },
      { id: 'b', lat: north(0.05)[0], lon: -0.12, time: min(1) }, // 50 m on
    ];
    expect(buildStops(points)).toHaveLength(2);
    expect(buildStops(points, { radius: 60 })).toHaveLength(1);
  });
});

describe('insertIndexForTime', () => {
  it('slots new photos in by time, leaving untimed waypoints in place', () => {
    const points = [{ time: null }, { time: min(5) }, { time: min(20) }, { time: null }];
    expect(insertIndexForTime(points, min(10))).toBe(2);
    expect(insertIndexForTime(points, min(1))).toBe(1); // after the manual start
    expect(insertIndexForTime(points, min(30))).toBe(3); // before the manual end
    expect(insertIndexForTime([{ time: null }], min(1))).toBe(1);
  });
});

describe('photoBudget', () => {
  it('is at most sixty an hour and a hundred in all', () => {
    expect(photoBudget(0)).toBe(2);
    expect(photoBudget(10 * 60000)).toBe(10);
    expect(photoBudget(60 * 60000)).toBe(60);
    expect(photoBudget(90 * 60000)).toBe(90);
    expect(photoBudget(4 * 3600000)).toBe(100);
  });
});

describe('thinPhotos', () => {
  it('leaves a steady ride along a straight road evenly spread', () => {
    const photos = Array.from({ length: 200 }, (_, i) => ({ lat: north(i * 0.1)[0], lon: -0.12, time: min(i) }));
    const kept = thinPhotos(photos, 40);
    expect(kept).toHaveLength(40);
    expect(kept[0]).toBe(0);
    expect(kept[kept.length - 1]).toBe(199);
    const gaps = kept.slice(1).map((k, i) => k - kept[i]);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(8);
  });

  it('keeps the turn, both ends of a long rest, and fixed photos', () => {
    const photos: ThinnablePhoto[] = [];
    // 5 km north, one photo every 100 m and every minute.
    for (let i = 0; i <= 50; i++) photos.push({ lat: north(i * 0.1)[0], lon: -0.12, time: min(i) });
    // An hour at the top, a photo every two minutes at the same spot.
    for (let i = 1; i <= 30; i++) photos.push({ lat: north(5)[0], lon: -0.12, time: min(50 + i * 2) });
    // Then 3 km east.
    for (let i = 1; i <= 30; i++) photos.push({ lat: north(5)[0], lon: -0.12 + i * 0.00144, time: min(110 + i) });
    photos[7].fixed = true;
    const kept = new Set(thinPhotos(photos, 12));
    expect(kept.size).toBe(12);
    expect(kept.has(0) && kept.has(photos.length - 1)).toBe(true);
    expect(kept.has(7)).toBe(true);
    const top = [...kept].filter((i) => i >= 50 && i <= 80).map((i) => photos[i].time);
    expect(Math.min(...top)).toBeLessThanOrEqual(min(52));
    expect(Math.max(...top)).toBeGreaterThanOrEqual(min(108));
  });

  it('leaves a small batch alone and never drops fixed photos', () => {
    const photos = Array.from({ length: 5 }, (_, i) => ({ lat: north(i)[0], lon: -0.12, time: min(i), fixed: true }));
    expect(thinPhotos(photos, 10)).toEqual([0, 1, 2, 3, 4]);
    expect(thinPhotos(photos, 2)).toEqual([0, 1, 2, 3, 4]);
  });
});
