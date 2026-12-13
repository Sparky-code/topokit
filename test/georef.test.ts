// Ported from Photo Route's test/screenshot.test.js.
import { describe, expect, it } from 'vitest';
import { haversine } from '../src/geometry.js';
import { fitLabels, latLonToPixel, pictureMetresPerPixel, pixelToLatLon, refineToPath, resamplePixels, solveTransform, type Pixel } from '../src/georef.js';
import { toMercator } from '../src/mercator.js';

// A pretend screenshot of central London: 6 m per pixel, top-left at this corner.
const CORNER = toMercator([51.53, -0.16]);
const TRUE = { scale: 6 / (40075016.686 * Math.cos((51.5 * Math.PI) / 180)), tx: CORNER[0], ty: CORNER[1] };
const at = (x: number, y: number) => pixelToLatLon(TRUE, [x, y]);

describe('transforms', () => {
  it('map both ways, at the right scale', () => {
    const px = latLonToPixel(TRUE, at(321, 123));
    expect(px[0]).toBeCloseTo(321, 6);
    expect(px[1]).toBeCloseTo(123, 6);
    expect(Math.abs(pictureMetresPerPixel(TRUE, 0) / 6 - 1)).toBeLessThan(0.01);
    expect(Math.abs(haversine(at(0, 0), at(100, 0)) - 600)).toBeLessThan(6);
  });

  it('solveTransform recovers a placement from matching points', () => {
    const pixels: Pixel[] = [[10, 20], [400, 80], [250, 600]];
    const t = solveTransform(pixels, pixels.map((p) => toMercator(at(p[0], p[1]))));
    expect(t && Math.abs(t.scale / TRUE.scale - 1)).toBeLessThan(1e-9);
    expect(solveTransform([[1, 1]], [[0.5, 0.5]])).toBeNull(); // one point fixes no scale
  });
});

describe('fitLabels', () => {
  it('fixes the placement from labels that agree, ignoring same-named places elsewhere', () => {
    const spots: Array<[string, number, number]> = [['Museum', 200, 150], ['Gallery', 700, 220], ['Market', 520, 600], ['Palace', 150, 640], ['Tower', 900, 500]];
    const matches = spots.map(([label, x, y], i) => {
      const [lat, lon] = at(x + (i % 2 ? 4 : -3), y + (i % 3) - 1); // a few pixels of label error
      return { label, pixel: [x, y] as Pixel, lat, lon, tolerance: 16 };
    });
    matches.push({ label: 'Museum', pixel: [200, 150], lat: 40.7794, lon: -73.9632, tolerance: 16 }); // another city
    matches.push({ label: 'Cafe', pixel: [400, 400], lat: 51.6, lon: -0.3, tolerance: 16 });
    matches.push({ label: 'Hotel', pixel: [640, 80], lat: 51.45, lon: 0.02, tolerance: 16 });
    const fit = fitLabels(matches);
    expect(fit?.labels).toBe(5);
    expect(Math.abs(fit!.transform.scale / TRUE.scale - 1)).toBeLessThan(0.02);
    expect(haversine(pixelToLatLon(fit!.transform, [500, 400]), at(500, 400))).toBeLessThan(25);
    expect(fitLabels(matches.slice(5))).toBeNull(); // the stray ones alone agree on nothing
    expect(fitLabels(matches.slice(0, 2))).toBeNull(); // two labels are not enough
  });

  it('counts a big place for less than a pinned one', () => {
    // 110 m per pixel: a map of a region.
    const corner = toMercator([23.7, 120.6]);
    const regional = { scale: 110 / (40075016.686 * Math.cos((23.2 * Math.PI) / 180)), tx: corner[0], ty: corner[1] };
    const spot = (label: string, x: number, y: number, off: [number, number], extent: number, tolerance = 60) => {
      const [lat, lon] = pixelToLatLon(regional, [x + off[0], y + off[1]]);
      return { label, pixel: [x, y] as Pixel, lat, lon, extent, tolerance };
    };
    const vague = [spot('Town', 500, 900, [40, 10], 15000), spot('Park', 300, 600, [-120, 30], 50000), spot('County', 250, 1050, [200, 150], 150000)];
    expect(fitLabels(vague)).toBeNull();
    expect(fitLabels(vague, { minLabels: 2, minScore: 0 })!.labels).toBeGreaterThanOrEqual(2);
    const firm = [...vague, spot('Station', 880, 120, [5, -4], 300), spot('Harbour', 700, 1500, [-6, 3], 800), spot('Temple', 150, 300, [3, 8], 100)];
    const fit = fitLabels(firm);
    expect(fit!.score).toBeGreaterThanOrEqual(3);
    expect(Math.abs(fit!.transform.scale / regional.scale - 1)).toBeLessThan(0.03);
  });
});

describe('refineToPath', () => {
  it('pulls a slightly-off placement onto the matched street path', () => {
    const pixels: Pixel[] = [[100, 100], [400, 120], [420, 500], [800, 520]];
    const samples = resamplePixels(pixels, 5);
    const street = samples.map((p) => at(p[0], p[1]));
    const off = { scale: TRUE.scale, tx: TRUE.tx + 6 * TRUE.scale, ty: TRUE.ty - 4 * TRUE.scale }; // 36 m east, 24 m north
    const { transform, error } = refineToPath(samples, off, street);
    expect(error).toBeGreaterThan(15);
    expect(haversine(pixelToLatLon(transform, [420, 500]), at(420, 500))).toBeLessThan(3);
  });

  it('resamplePixels keeps both ends and the spacing', () => {
    const out = resamplePixels([[0, 0], [10, 0], [10, 7]], 4);
    expect(out[0]).toEqual([0, 0]);
    expect(out[out.length - 1]).toEqual([10, 7]);
    expect(out).toHaveLength(6); // 0, 4, 8, (10,2), (10,6), end
  });
});
