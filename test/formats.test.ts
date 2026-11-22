import { describe, expect, it } from 'vitest';
import { decodePolyline, decodePolyline6, encodePolyline } from '../src/formats.js';

describe('polyline', () => {
  it('decodes precision 6 (ported from route)', () => {
    expect(decodePolyline6('_izlhA~rlgdF_{geC~ywl@_kwzCn`{nI')).toEqual([
      [38.5, -120.2],
      [40.7, -120.95],
      [43.252, -126.453],
    ]);
  });

  it("decodes precision 5 (Google's reference example)", () => {
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5)).toEqual([
      [38.5, -120.2],
      [40.7, -120.95],
      [43.252, -126.453],
    ]);
  });

  it('encodes as the inverse of decode', () => {
    const coords: Array<[number, number]> = [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]];
    expect(encodePolyline(coords, 5)).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(encodePolyline(coords)).toBe('_izlhA~rlgdF_{geC~ywl@_kwzCn`{nI');
    expect(decodePolyline6(encodePolyline([[-33.8688, 151.2093], [0, 0]]))).toEqual([[-33.8688, 151.2093], [0, 0]]);
  });
});
