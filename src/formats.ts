/**
 * Encoded geometry formats. Pure; no I/O.
 */

/**
 * Decode an encoded polyline (Google's algorithm) into [lat, lon] pairs.
 * `precision` is the number of decimal places: 6 for Valhalla/OSRM
 * `polyline6`, 5 for Google Maps and OSRM's default.
 */
export function decodePolyline(str: string, precision = 6): Array<[number, number]> {
  const factor = 10 ** precision;
  const coords: Array<[number, number]> = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  const next = () => {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = str.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < str.length) {
    lat += next();
    lon += next();
    coords.push([lat / factor, lon / factor]);
  }
  return coords;
}

/** Decode a precision-6 polyline (Valhalla's `shape`, OSRM `polyline6`). */
export const decodePolyline6 = (str: string): Array<[number, number]> => decodePolyline(str, 6);

/** Encode [lat, lon] pairs as a polyline string; the inverse of `decodePolyline`. */
export function encodePolyline(coords: ReadonlyArray<readonly [number, number]>, precision = 6): string {
  const factor = 10 ** precision;
  let out = '';
  let prevLat = 0;
  let prevLon = 0;
  const put = (value: number) => {
    let v = value < 0 ? ~(value << 1) : value << 1;
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    out += String.fromCharCode(v + 63);
  };
  for (const [latDeg, lonDeg] of coords) {
    const lat = Math.round(latDeg * factor);
    const lon = Math.round(lonDeg * factor);
    put(lat - prevLat);
    put(lon - prevLon);
    prevLat = lat;
    prevLon = lon;
  }
  return out;
}
