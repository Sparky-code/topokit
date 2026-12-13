import { describe, expect, it } from 'vitest';
import { availableBasemaps, basemap, maplibreSource, selfHostedBasemap } from '../src/basemaps.js';
import { PROVIDERS, checkUse, creditsFor, creditsHtml, creditsText } from '../src/providers.js';

describe('providers', () => {
  it('has terms, a policy and a check date for every provider', () => {
    for (const p of Object.values(PROVIDERS)) {
      expect(p.policy).toMatch(/^https:\/\//);
      expect(p.checked).toMatch(/^\d{4}-\d{2}$/);
      expect(p.credits.length).toBeGreaterThan(0);
    }
  });

  it('refuses commercial use where the terms do not allow it', () => {
    expect(checkUse('stadia', 'personal').allowed).toBe(true);
    expect(checkUse('stadia', 'commercial')).toMatchObject({ allowed: false });
    expect(checkUse('stadia', 'commercial', { paidPlan: true }).allowed).toBe(true);
    expect(checkUse('open-meteo', 'commercial').allowed).toBe(false);
    expect(checkUse('openfreemap', 'commercial')).toEqual({ allowed: true });
    // Light-use servers are allowed, with a caution.
    expect(checkUse('nominatim', 'commercial')).toMatchObject({ allowed: true, reason: expect.stringContaining('light use') });
  });

  it('lists each credit once, OpenStreetMap last', () => {
    const credits = creditsFor(['self-hosted', 'stadia', 'openfreemap']);
    expect(creditsText(credits)).toBe('© Stadia Maps · © OpenMapTiles · OpenFreeMap · © OpenStreetMap contributors');
    expect(creditsHtml(creditsFor(['nominatim']))).toBe('<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>');
  });
});

describe('basemaps', () => {
  it('gives Leaflet tiles and credit for OpenStreetMap', () => {
    const osm = basemap('osm');
    expect(osm.raster).toEqual({ url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', maxZoom: 19, tileSize: 256 });
    expect(osm.attribution).toContain('© OpenStreetMap contributors');
  });

  it('gives MapLibre a style, or the tiles and fonts to build one', () => {
    const liberty = basemap('openfreemap-liberty', { use: 'commercial' });
    expect(liberty.style).toBe('https://tiles.openfreemap.org/styles/liberty');
    expect(maplibreSource(liberty)).toEqual({ type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: liberty.attribution });
    expect(liberty.glyphs).toContain('{fontstack}/{range}.pbf');
    expect(liberty.credits.map((c) => c.text)).toEqual(['OpenFreeMap', '© OpenMapTiles', '© OpenStreetMap contributors']);
  });

  it('adds the Stadia key, and refuses Stadia for a commercial app without a paid plan', () => {
    const outdoors = basemap('stadia-outdoors', { apiKey: 'k&1' });
    expect(outdoors.raster!.url).toBe('https://tiles.stadiamaps.com/tiles/outdoors/{z}/{x}/{y}{r}.png?api_key=k%261');
    expect(outdoors.style).toBe('https://tiles.stadiamaps.com/styles/outdoors.json?api_key=k%261');
    expect(outdoors.englishFirst).toBe(true);
    expect(basemap('openfreemap-bright', { apiKey: 'k' }).style).not.toContain('api_key'); // only Stadia's take it
    expect(() => basemap('stadia-outdoors', { use: 'commercial' })).toThrow(/paid plan/);
    expect(basemap('stadia-outdoors', { use: 'commercial', paidPlan: true }).provider).toBe('stadia');
  });

  it('lists what an app may use', () => {
    const ids = availableBasemaps({ use: 'commercial' });
    expect(ids.map((b) => b.id)).toEqual(['osm', 'openfreemap-liberty', 'openfreemap-bright', 'openfreemap-positron']);
    expect(ids[0].caution).toMatch(/light use/);
    expect(availableBasemaps().map((b) => b.id)).toContain('stadia-alidade-smooth-dark');
  });

  it('describes your own tile server, PMTiles included', () => {
    const own = selfHostedBasemap({ tiles: 'pmtiles://https://maps.example.org/region.pmtiles', glyphs: 'https://maps.example.org/fonts/{fontstack}/{range}.pbf' });
    expect(maplibreSource(own)).toMatchObject({ type: 'vector', url: 'pmtiles://https://maps.example.org/region.pmtiles' });
    expect(own.credits.map((c) => c.text)).toEqual(['© OpenMapTiles', '© OpenStreetMap contributors']);
    const raster = selfHostedBasemap({ raster: { url: 'https://maps.example.org/{z}/{x}/{y}{r}.png', maxZoom: 18, tileSize: 256 }, openMapTiles: false });
    expect(maplibreSource(raster)).toMatchObject({ type: 'raster', tiles: ['https://maps.example.org/{z}/{x}/{y}.png'] });
    expect(raster.credits.map((c) => c.text)).toEqual(['© OpenStreetMap contributors']);
    expect(() => selfHostedBasemap({})).toThrow();
  });
});
