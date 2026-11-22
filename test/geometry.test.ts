// Cases ported from route test/core.test.js, plus new ones for simplify and bbox.
import { describe, expect, it } from 'vitest';
import {
  bbox,
  cumulative,
  distanceToPath,
  haversine,
  nearestOnPath,
  pathLength,
  removeBacktracks,
  simplify,
  simplifyIndices,
} from '../src/geometry.js';
import { north } from './helpers.js';

describe('haversine', () => {
  it('matches a known distance', () => {
    const d = haversine([51.5007, -0.1246], [48.8584, 2.2945]); // Big Ben to the Eiffel Tower
    expect(Math.abs(d - 340_500)).toBeLessThan(1500);
  });
});

describe('path length', () => {
  it('sums segments, and cumulative ends at the total', () => {
    const line = [north(0), north(1), north(3)];
    expect(pathLength(line)).toBeCloseTo(3000, -1);
    const cum = cumulative(line);
    expect(cum[0]).toBe(0);
    expect(cum[2]).toBeCloseTo(pathLength(line), 6);
  });
});

describe('nearestOnPath', () => {
  it('projects onto the nearest segment and reports distance along', () => {
    const line = [north(0), north(2)];
    const p: [number, number] = [north(1)[0], -0.12 + 0.00145]; // ~100 m east of the 1 km mark
    const r = nearestOnPath(p, line);
    expect(r.distance).toBeCloseTo(100, -1);
    // The local flat projection is within about 1% of great-circle distance.
    expect(Math.abs(r.along - 1000)).toBeLessThan(10);
    expect(distanceToPath(p, line)).toBe(r.distance);
  });

  it('handles single-point and empty paths', () => {
    expect(nearestOnPath(north(1), [north(0)]).distance).toBeCloseTo(1000, -1);
    expect(nearestOnPath(north(1), []).distance).toBe(Infinity);
  });
});

describe('removeBacktracks', () => {
  it('removes short backtracks inside a line', () => {
    const junction = north(1);
    const side: [number, number] = [junction[0], junction[1] + 0.00058]; // 40 m east
    const line = [north(0), junction, side, junction, north(2)];
    expect(removeBacktracks(line)).toEqual([north(0), junction, north(2)]);
    expect(removeBacktracks(line, 20)).toEqual(line);
    expect(removeBacktracks([north(0), north(1), north(2)])).toEqual([north(0), north(1), north(2)]);
  });
});

describe('simplify', () => {
  // 600 m north, then 300 m east, then 40 m north (route's shaping-point fixture).
  const corner1 = north(0.6);
  const corner2: [number, number] = [corner1[0], corner1[1] + 0.00434];
  const end: [number, number] = [corner2[0] + 0.00036, corner2[1]];
  const line = [north(0), north(0.2), north(0.4), corner1, corner2, end];

  it('keeps the corners and drops points on straight stretches', () => {
    expect(simplifyIndices(line, 15)).toEqual([0, 3, 4, 5]);
    expect(simplify(line, 15)).toEqual([north(0), corner1, corner2, end]);
  });

  it('drops a small corner when the tolerance exceeds it', () => {
    expect(simplifyIndices(line, 60)).toEqual([0, 3, 5]);
  });

  it('leaves short lines alone', () => {
    expect(simplifyIndices([north(0), north(1)], 10)).toEqual([0, 1]);
    expect(simplify([], 10)).toEqual([]);
  });
});

describe('bbox', () => {
  it('returns [west, south, east, north]', () => {
    expect(bbox([[51.5, -0.12], [48.85, 2.29], [50, 1]])).toEqual([-0.12, 48.85, 2.29, 51.5]);
    expect(bbox([])).toBeNull();
  });
});
