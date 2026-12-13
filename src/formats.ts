/**
 * Geometry formats: encoded polylines and GPX. Pure; no I/O, no DOM.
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

// ---- GPX ------------------------------------------------------------------

export interface GpxPoint {
  lat: number;
  lon: number;
  /** Metres above sea level. */
  ele?: number | null;
  /** Epoch milliseconds (UTC). */
  time?: number | null;
  name?: string;
}

export interface GpxTrack {
  name?: string;
  description?: string;
  /** The activity, as apps write it: running, walking, cycling, hiking… */
  type?: string;
  /** One or more unbroken runs of points (a pause in recording starts a new one). */
  segments: GpxPoint[][];
}

export interface Gpx {
  name?: string;
  description?: string;
  /** Epoch milliseconds, from the metadata. */
  time?: number;
  tracks: GpxTrack[];
  /** Planned routes (<rte>): each a list of points. */
  routes: Array<{ name?: string; points: GpxPoint[] }>;
  waypoints: GpxPoint[];
}

export interface ToGpxOptions {
  name?: string;
  description?: string;
  /** The activity type, e.g. "running". Strava and others read it. */
  type?: string;
  /** The app that wrote the file. Default "topokit". */
  creator?: string;
}

const xmlEscape = (s: string) =>
  s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c] as string);
const isoTime = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');

/**
 * A GPX 1.1 file with one track. `points` is one segment, or a list of
 * segments. Positions are written to six decimals (about 10 cm), heights to
 * one.
 */
export function toGpx(points: ReadonlyArray<GpxPoint> | ReadonlyArray<ReadonlyArray<GpxPoint>>, options: ToGpxOptions = {}): string {
  const segments = (points.length && Array.isArray(points[0]) ? points : [points]) as ReadonlyArray<ReadonlyArray<GpxPoint>>;
  const { name = 'Activity', description = '', type = '', creator = 'topokit' } = options;
  const firstTime = segments.flat().find((p) => p.time != null)?.time;
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<gpx version="1.1" creator="${xmlEscape(creator)}" xmlns="http://www.topografix.com/GPX/1/1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">`,
    ' <metadata>',
    `  <name>${xmlEscape(name)}</name>`,
  ];
  if (description) lines.push(`  <desc>${xmlEscape(description)}</desc>`);
  if (firstTime != null) lines.push(`  <time>${isoTime(firstTime)}</time>`);
  lines.push(' </metadata>', ' <trk>', `  <name>${xmlEscape(name)}</name>`);
  if (description) lines.push(`  <desc>${xmlEscape(description)}</desc>`);
  if (type) lines.push(`  <type>${xmlEscape(type)}</type>`);
  for (const segment of segments) {
    lines.push('  <trkseg>');
    for (const p of segment) {
      const ele = p.ele != null && Number.isFinite(p.ele) ? `<ele>${p.ele.toFixed(1)}</ele>` : '';
      const time = p.time != null ? `<time>${isoTime(p.time)}</time>` : '';
      lines.push(`   <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">${ele}${time}</trkpt>`);
    }
    lines.push('  </trkseg>');
  }
  lines.push(' </trk>', '</gpx>', '');
  return lines.join('\n');
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', apos: "'", quot: '"' };
const xmlText = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, text: string) => text.replace(/&/g, '&amp;'))
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, code: string) =>
      code[0] === '#'
        ? String.fromCodePoint(code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1)))
        : (ENTITIES[code] ?? whole),
    )
    .trim();

// Element names may carry a namespace prefix (<gpx:trkpt>); attributes come in any order and either quote.
const tag = (name: string) => new RegExp(`<(?:\\w+:)?${name}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${name}\\s*>)`, 'gi');
const attr = (attrs: string, name: string) => attrs.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'))?.slice(1).find((v) => v != null);
/** The text of the first direct-looking child element `name`, outside any nested element of `skip`. */
function child(body: string, name: string, skip: string[] = []): string | undefined {
  let outer = body;
  for (const inner of skip) outer = outer.replace(tag(inner), '');
  const m = tag(name).exec(outer);
  return m && m[2] != null ? xmlText(m[2]) : undefined;
}

function pointOf(attrs: string, body = ''): GpxPoint | null {
  const lat = Number(attr(attrs, 'lat'));
  const lon = Number(attr(attrs, 'lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const p: GpxPoint = { lat, lon };
  const ele = child(body, 'ele');
  if (ele !== undefined && ele !== '' && Number.isFinite(Number(ele))) p.ele = Number(ele);
  const time = child(body, 'time');
  if (time) {
    const ms = Date.parse(time);
    if (Number.isFinite(ms)) p.time = ms;
  }
  const name = child(body, 'name');
  if (name) p.name = name;
  return p;
}

function pointsIn(body: string, name: string): GpxPoint[] {
  const out: GpxPoint[] = [];
  for (const m of body.matchAll(tag(name))) {
    const p = pointOf(m[1], m[2] ?? '');
    if (p) out.push(p);
  }
  return out;
}

/**
 * Read a GPX file (1.0 or 1.1): its tracks, routes and waypoints. Points
 * without a valid position are skipped; extensions (heart rate, cadence) are
 * ignored. Throws when the text is not GPX.
 */
export function parseGpx(xml: string): Gpx {
  if (!/<(?:\w+:)?gpx\b/i.test(xml)) throw new Error('Not a GPX file');
  const body = xml.replace(/<!--[\s\S]*?-->/g, '');
  const metadata = tag('metadata').exec(body)?.[2] ?? '';
  const outside = ['trk', 'rte', 'wpt', 'metadata'];
  const name = child(metadata, 'name') ?? child(body.replace(/^[\s\S]*?<(?:\w+:)?gpx\b[^>]*>/i, ''), 'name', outside);
  const description = child(metadata, 'desc') ?? undefined;
  const timeText = child(metadata, 'time') ?? child(body.replace(/^[\s\S]*?<(?:\w+:)?gpx\b[^>]*>/i, ''), 'time', outside);
  const time = timeText ? Date.parse(timeText) : NaN;

  const tracks: GpxTrack[] = [];
  for (const m of body.matchAll(tag('trk'))) {
    const trk = m[2] ?? '';
    const segments = [...trk.matchAll(tag('trkseg'))].map((s) => pointsIn(s[2] ?? '', 'trkpt')).filter((s) => s.length);
    const track: GpxTrack = { segments };
    const tName = child(trk, 'name', ['trkseg']);
    const tDesc = child(trk, 'desc', ['trkseg']);
    const tType = child(trk, 'type', ['trkseg']);
    if (tName) track.name = tName;
    if (tDesc) track.description = tDesc;
    if (tType) track.type = tType;
    tracks.push(track);
  }
  const routes = [...body.matchAll(tag('rte'))].map((m) => {
    const rte = m[2] ?? '';
    const rName = child(rte, 'name', ['rtept']);
    return { ...(rName ? { name: rName } : {}), points: pointsIn(rte, 'rtept') };
  });
  return {
    ...(name ? { name } : {}),
    ...(description ? { description } : {}),
    ...(Number.isFinite(time) ? { time } : {}),
    tracks,
    routes,
    waypoints: pointsIn(body, 'wpt'),
  };
}

/** Every track point in a GPX file, in order, as one line (segments joined). */
export const gpxPoints = (gpx: Gpx): GpxPoint[] => gpx.tracks.flatMap((t) => t.segments.flat());
