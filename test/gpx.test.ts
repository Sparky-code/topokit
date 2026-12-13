import { describe, expect, it } from 'vitest';
import { gpxPoints, parseGpx, toGpx } from '../src/formats.js';
import { min } from './helpers.js';

describe('toGpx', () => {
  // Ported from Photo Route's test/core.test.js.
  it('is well formed, timed in UTC and escaped', () => {
    const gpx = toGpx(
      [
        { lat: 51.5, lon: -0.12, time: min(0), ele: 12.34 },
        { lat: 51.5001, lon: -0.1201, time: min(0) + 1000 },
      ],
      { name: 'Tom & Jo <run>', type: 'hiking', creator: 'Photo Route' },
    );
    expect(gpx).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<gpx version="1.1" creator="Photo Route"/);
    expect(gpx).toContain('<name>Tom &amp; Jo &lt;run&gt;</name>');
    expect(gpx).toContain('<type>hiking</type>');
    expect(gpx).toContain('<trkpt lat="51.500000" lon="-0.120000"><ele>12.3</ele><time>2026-10-31T08:30:00Z</time></trkpt>');
    expect(gpx).toContain('<trkpt lat="51.500100" lon="-0.120100"><time>2026-10-31T08:30:01Z</time></trkpt>');
    expect(gpx.match(/<trkpt /g)).toHaveLength(2);
  });

  it('writes several segments, and points without times', () => {
    const gpx = toGpx([[{ lat: 1, lon: 2 }], [{ lat: 3, lon: 4 }]]);
    expect(gpx.match(/<trkseg>/g)).toHaveLength(2);
    expect(gpx).not.toContain('<time>');
    expect(gpx).toContain('creator="topokit"');
  });
});

describe('parseGpx', () => {
  it('reads back what toGpx writes', () => {
    const points = [
      { lat: 46.020712, lon: 7.749254, ele: 1608.5, time: min(0) },
      { lat: 46.0201, lon: 7.7488, ele: 1610, time: min(1) },
    ];
    const gpx = parseGpx(toGpx([points, [{ lat: 46.019, lon: 7.748 }]], { name: 'Zermatt & back', description: 'A walk', type: 'walking' }));
    expect(gpx.name).toBe('Zermatt & back');
    expect(gpx.description).toBe('A walk');
    expect(gpx.time).toBe(min(0));
    expect(gpx.tracks).toHaveLength(1);
    expect(gpx.tracks[0]).toMatchObject({ name: 'Zermatt & back', type: 'walking' });
    expect(gpx.tracks[0].segments).toEqual([points, [{ lat: 46.019, lon: 7.748 }]]);
    expect(gpxPoints(gpx)).toHaveLength(3);
  });

  it('reads GPX 1.0, routes, waypoints, prefixes, single quotes, CDATA and entities', () => {
    const gpx = parseGpx(`<?xml version="1.0"?>
      <gpx:gpx version="1.0" xmlns:gpx="http://www.topografix.com/GPX/1/0">
        <gpx:name><![CDATA[Café & <Co>]]></gpx:name>
        <!-- <trkpt lat="0" lon="0"/> a comment, not a point -->
        <gpx:wpt lon='7.75' lat='46.02'><gpx:name>Hut &#x2013; top</gpx:name><gpx:ele>2500</gpx:ele></gpx:wpt>
        <gpx:rte><gpx:name>Plan</gpx:name><gpx:rtept lat="1" lon="2"/><gpx:rtept lat="3" lon="4"/></gpx:rte>
        <gpx:trk><gpx:trkseg>
          <gpx:trkpt lat="10" lon="20"><gpx:time>2026-10-31T08:30:00.500Z</gpx:time><gpx:extensions><hr>140</hr></gpx:extensions></gpx:trkpt>
          <gpx:trkpt lat="bad" lon="20"/>
        </gpx:trkseg></gpx:trk>
      </gpx:gpx>`);
    expect(gpx.name).toBe('Café & <Co>');
    expect(gpx.waypoints).toEqual([{ lat: 46.02, lon: 7.75, ele: 2500, name: 'Hut – top' }]);
    expect(gpx.routes).toEqual([{ name: 'Plan', points: [{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }] }]);
    expect(gpx.tracks[0].segments).toEqual([[{ lat: 10, lon: 20, time: min(0) + 500 }]]);
  });

  it('refuses text that is not GPX', () => {
    expect(() => parseGpx('<kml></kml>')).toThrow('Not a GPX file');
  });
});
