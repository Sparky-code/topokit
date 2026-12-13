import { describe, expect, it } from 'vitest';
import { MAX_LATITUDE, fitCamera, fromMercator, fromWorld, metresPerPixel, panCamera, toMercator, toWorld } from '../src/mercator.js';

describe('mercator', () => {
  it('round-trips positions and keeps the poles finite', () => {
    const [lat, lon] = fromMercator(toMercator([51.5007, -0.1246]));
    expect(lat).toBeCloseTo(51.5007, 9);
    expect(lon).toBeCloseTo(-0.1246, 9);
    expect(toMercator([0, 0])).toEqual([0.5, 0.5]);
    expect(toMercator([90, 0])[1]).toBeCloseTo(0, 9);
    expect(fromMercator([0, 0])[0]).toBeCloseTo(MAX_LATITUDE, 6);
  });

  it('converts to world pixels at a zoom, 512 or 256 px tiles', () => {
    expect(toWorld([0, 0], 1)).toEqual([512, 512]);
    expect(toWorld([0, 180], 0, 256)).toEqual([256, 128]);
    const back = fromWorld(toWorld([46.02, 7.75], 13), 13);
    expect(back[0]).toBeCloseTo(46.02, 9);
    // About 19 m per pixel at the equator at zoom 13 on 512 px tiles.
    expect(metresPerPixel(0, 13)).toBeCloseTo(9.55, 1);
    expect(metresPerPixel(0, 13, 256)).toBeCloseTo(19.11, 1);
  });

  it('fits a box in a frame, the same scale both ways, within maxZoom', () => {
    const cam = fitCamera([-0.2, 51.45, 0, 51.55], 800, 400, { padding: 20 });
    expect(cam.lngLat).toEqual([cam.center[1], cam.center[0]]);
    expect(cam.center[1]).toBeCloseTo(-0.1, 9);
    // The box's height in pixels at that zoom fits the frame less its padding.
    const [, top] = toWorld([51.55, -0.2], cam.zoom);
    const [, bottom] = toWorld([51.45, 0], cam.zoom);
    expect(bottom - top).toBeCloseTo(360, 6);
    expect(fitCamera([7.75, 46.02, 7.75, 46.02], 400, 400, { maxZoom: 14 }).zoom).toBe(14); // one point
  });

  it('pans a camera by pixels at its zoom', () => {
    const cam = fitCamera([-0.2, 51.45, 0, 51.55], 800, 400);
    const moved = panCamera(cam, 256, 0);
    const [x0] = toWorld(cam.center, cam.zoom);
    const [x1] = toWorld(moved.center, cam.zoom);
    expect(x1 - x0).toBeCloseTo(256, 6);
    expect(moved.zoom).toBe(cam.zoom);
  });
});
