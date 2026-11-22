/**
 * When was a photo taken? EXIF parsing and capture-time zone resolution.
 * Pure; runs in browsers and Node.
 *
 * EXIF DateTimeOriginal is the camera's wall clock with no zone. To place a
 * photo on a real timeline (and order a multi-country trip correctly) its UTC
 * offset is needed. Sources, best first:
 *
 *   1. OffsetTimeOriginal (EXIF 2.31; most phones since ~2019)
 *   2. GPSDateStamp + GPSTimeStamp, which are UTC: offset = wall clock − GPS,
 *      trusted only when it is a real zone and plausible for the longitude
 *   3. A default offset supplied by the caller (what the camera was set to)
 *   4. Unknown: the wall clock is treated as UTC so ordering mostly works
 *
 * Days on a trip timeline group by the local wall-clock date, because "day 3
 * of the trip" is a local notion, not a UTC one.
 *
 * Read EXIF with exifr using `EXIFR_OPTIONS`: values must stay raw, because
 * exifr's revived dates are built in the reader's local zone, which silently
 * corrupts trips across time zones.
 */

export type CaptureTimeSource = 'EXIF_OFFSET' | 'GPS_CLOCK' | 'DEFAULT_OFFSET' | 'UNKNOWN';

export interface CaptureTimeInput {
  /** Wall clock, "YYYY-MM-DDTHH:mm:ss". */
  localTakenAt: string | null;
  /** From OffsetTimeOriginal (or a fallback tag), minutes east of UTC. */
  exifOffsetMinutes: number | null;
  /** From GPSDateStamp + GPSTimeStamp, epoch ms (UTC). */
  gpsUtcMs: number | null;
  /**
   * The photo's longitude, when known. Used to reject GPS-derived offsets
   * that are implausible for where the photo was taken (a stale GPS fix).
   */
  longitude?: number | null;
}

export interface ResolvedCaptureTime {
  takenAt: Date | null;
  localTakenAt: string | null;
  utcOffsetMinutes: number | null;
  takenAtSource: CaptureTimeSource | null;
}

/** exifr options that keep values raw, as `normalizeExif` expects. */
export const EXIFR_OPTIONS = {
  tiff: true,
  ifd0: true,
  exif: true,
  gps: true,
  reviveValues: false,
  translateValues: false,
  mergeOutput: true,
} as const;

export const LOCAL_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/;

/** Real-world offsets run from UTC−12 to UTC+14. */
export const MIN_OFFSET_MINUTES = -12 * 60;
export const MAX_OFFSET_MINUTES = 14 * 60;

/** GPS and camera clocks drift; offsets snap to the nearest 15 minutes. */
const OFFSET_STEP = 15;

/**
 * How far (in hours) a zone may sit from the longitude's solar time and still
 * be believed. Political zones stray a long way (western China runs on
 * UTC+8), but not this far.
 */
const MAX_ZONE_DRIFT_HOURS = 3.5;

export function isValidOffset(minutes: number): boolean {
  return (
    Number.isInteger(minutes) &&
    minutes >= MIN_OFFSET_MINUTES &&
    minutes <= MAX_OFFSET_MINUTES &&
    minutes % OFFSET_STEP === 0
  );
}

/**
 * Whether an offset is believable for a longitude: within a few hours of
 * the longitude's solar time, wrapping round the antimeridian.
 */
export function isPlausibleOffsetForLongitude(minutes: number, longitude: number): boolean {
  const diff = Math.abs(minutes / 60 - longitude / 15) % 24;
  return Math.min(diff, 24 - diff) <= MAX_ZONE_DRIFT_HOURS;
}

/** "2025:09:14 18:22:05" (EXIF) → "2025-09-14T18:22:05". Null if not a real date. */
export function parseExifDateTime(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const m = value.trim().match(/^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  const local = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
  return localToUtcMs(local) === null ? null : local;
}

/** "+02:00" / "-0530" / "Z" → minutes east of UTC. Null if not a real zone. */
export function parseOffset(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (v === 'Z') return 0;
  const m = v.match(/^([+-])(\d{2}):?(\d{2})$/);
  if (!m) return null;
  const minutes = (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
  return isValidOffset(minutes) ? minutes : null;
}

/** GPSDateStamp ("2025:09:14") + GPSTimeStamp ([16, 22, 5] or "16:22:05") → epoch ms. */
export function parseGpsUtc(dateStamp: unknown, timeStamp: unknown): number | null {
  if (typeof dateStamp !== 'string') return null;
  const d = dateStamp.trim().match(/^(\d{4})[:-](\d{2})[:-](\d{2})$/);
  if (!d) return null;

  let parts: number[] | null = null;
  if (Array.isArray(timeStamp) && timeStamp.length === 3) {
    parts = timeStamp.map(Number);
  } else if (typeof timeStamp === 'string') {
    const t = timeStamp.trim().match(/^(\d{1,2}):(\d{2}):(\d{2}(?:\.\d+)?)$/);
    if (t) parts = [Number(t[1]), Number(t[2]), Number(t[3])];
  }
  if (!parts || parts.some((n) => !Number.isFinite(n))) return null;
  const [h, mi, s] = parts;
  if (h > 23 || mi > 59 || s >= 61) return null;

  return Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), h, mi, Math.floor(s));
}

/** Interpret a wall-clock string as if it were UTC. Null if not a real date. */
export function localToUtcMs(local: string): number | null {
  const m = local.match(LOCAL_DATETIME_RE);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  const ms = Date.UTC(y, mo - 1, d, h, mi, s);
  const check = new Date(ms);
  // Reject rollovers like Feb 30 and camera "0000:00:00" placeholders.
  if (
    y < 1900 ||
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== mo - 1 ||
    check.getUTCDate() !== d ||
    h > 23 ||
    mi > 59 ||
    s > 59
  ) {
    return null;
  }
  return ms;
}

function snapOffset(minutes: number): number {
  return Math.round(minutes / OFFSET_STEP) * OFFSET_STEP;
}

/**
 * Resolve a photo's capture instant. `defaultOffsetMinutes` is the
 * camera-clock offset to assume when the photo itself does not say (null
 * when there is none).
 */
export function resolveCaptureTime(
  input: CaptureTimeInput,
  defaultOffsetMinutes: number | null = null,
): ResolvedCaptureTime {
  const localMs = input.localTakenAt ? localToUtcMs(input.localTakenAt) : null;
  if (localMs === null || !input.localTakenAt) {
    return { takenAt: null, localTakenAt: null, utcOffsetMinutes: null, takenAtSource: null };
  }

  let offset: number | null = null;
  let source: CaptureTimeSource = 'UNKNOWN';

  if (input.exifOffsetMinutes != null && isValidOffset(input.exifOffsetMinutes)) {
    offset = input.exifOffsetMinutes;
    source = 'EXIF_OFFSET';
  } else if (input.gpsUtcMs != null) {
    const derived = snapOffset((localMs - input.gpsUtcMs) / 60_000);
    // A GPS fix can be stale, so only trust offsets that are physically
    // possible and plausible for where the photo was taken.
    const plausible =
      isValidOffset(derived) &&
      (input.longitude == null || isPlausibleOffsetForLongitude(derived, input.longitude));
    if (plausible) {
      offset = derived;
      source = 'GPS_CLOCK';
    }
  }

  if (offset === null && defaultOffsetMinutes !== null && isValidOffset(defaultOffsetMinutes)) {
    offset = defaultOffsetMinutes;
    source = 'DEFAULT_OFFSET';
  }

  return {
    takenAt: new Date(localMs - (offset ?? 0) * 60_000),
    localTakenAt: input.localTakenAt,
    utcOffsetMinutes: offset,
    takenAtSource: source,
  };
}

/** "2025-09-14T18:22:05" → "2025-09-14". */
export function localDay(localTakenAt: string | null): string | null {
  return localTakenAt && LOCAL_DATETIME_RE.test(localTakenAt) ? localTakenAt.slice(0, 10) : null;
}

/** 120 → "UTC+02:00", -570 → "UTC−09:30". */
export function formatOffset(minutes: number | null): string {
  if (minutes === null) return 'unknown zone';
  const sign = minutes < 0 ? '−' : '+';
  const abs = Math.abs(minutes);
  const h = String(Math.floor(abs / 60)).padStart(2, '0');
  const m = String(abs % 60).padStart(2, '0');
  return `UTC${sign}${h}:${m}`;
}

/** Every valid offset, for pickers. */
export function offsetOptions(): number[] {
  const out: number[] = [];
  for (let m = MIN_OFFSET_MINUTES; m <= MAX_OFFSET_MINUTES; m += OFFSET_STEP) out.push(m);
  return out;
}

// ---------------------------------------------------------------------------
// EXIF normalization
// ---------------------------------------------------------------------------

export interface NormalizedExif extends CaptureTimeInput {
  latitude: number | null;
  longitude: number | null;
  altitude: number | null;
  heading: number | null;
  orientation: number | null;
  cameraMake: string | null;
  cameraModel: string | null;
}

type Raw = Record<string, unknown>;

function num(v: unknown): number | null {
  // With reviveValues off, BYTE tags (e.g. GPSAltitudeRef) arrive as Uint8Array(1).
  if ((ArrayBuffer.isView(v) || Array.isArray(v)) && (v as ArrayLike<unknown>).length === 1) {
    v = (v as ArrayLike<unknown>)[0];
  }
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

function str(v: unknown, max = 100): string | null {
  if (typeof v !== 'string') return null;
  // Camera strings are often NUL-padded.
  const s = v.replace(/\0/g, '').trim();
  return s ? s.slice(0, max) : null;
}

/** [deg, min, sec] or decimal, plus "N"/"S"/"E"/"W" → signed decimal degrees. */
export function dmsToDecimal(value: unknown, ref: unknown): number | null {
  let deg: number | null = null;
  if (Array.isArray(value) && value.length >= 1) {
    const [d, m = 0, s = 0] = value.map(Number);
    if ([d, m, s].every(Number.isFinite)) deg = d + m / 60 + s / 3600;
  } else {
    deg = num(value);
  }
  if (deg === null) return null;
  const r = typeof ref === 'string' ? ref.trim().toUpperCase() : '';
  return r === 'S' || r === 'W' ? -Math.abs(deg) : deg;
}

/**
 * Normalize raw EXIF tags (from exifr with `EXIFR_OPTIONS`) into position,
 * capture-time inputs and camera details. Out-of-range positions and 0,0
 * ("Null Island", written by some apps without a fix) become null.
 *
 * Pass the result to `resolveCaptureTime` to get the capture instant.
 */
export function normalizeExif(raw: Raw | null | undefined): NormalizedExif {
  const r = raw ?? {};

  const localTakenAt =
    parseExifDateTime(r.DateTimeOriginal) ??
    parseExifDateTime(r.CreateDate) ??
    parseExifDateTime(r.DateTimeDigitized);
  const exifOffsetMinutes =
    parseOffset(r.OffsetTimeOriginal) ?? parseOffset(r.OffsetTimeDigitized) ?? parseOffset(r.OffsetTime);
  const gpsUtcMs = parseGpsUtc(r.GPSDateStamp, r.GPSTimeStamp);

  // Prefer the raw GPS tags; fall back to the decimal latitude/longitude that
  // exifr adds to its merged output.
  let latitude = dmsToDecimal(r.GPSLatitude, r.GPSLatitudeRef) ?? num(r.latitude);
  let longitude = dmsToDecimal(r.GPSLongitude, r.GPSLongitudeRef) ?? num(r.longitude);
  const outOfRange =
    latitude === null ||
    longitude === null ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180 ||
    (latitude === 0 && longitude === 0);
  if (outOfRange) {
    latitude = null;
    longitude = null;
  }

  let altitude = num(r.GPSAltitude);
  // GPSAltitudeRef 1 = below sea level.
  if (altitude !== null && num(r.GPSAltitudeRef) === 1) altitude = -altitude;

  let heading = num(r.GPSImgDirection);
  if (heading !== null && (heading < 0 || heading > 360)) heading = null;

  const orientationRaw = num(r.Orientation);
  const orientation =
    orientationRaw !== null && Number.isInteger(orientationRaw) && orientationRaw >= 1 && orientationRaw <= 8
      ? orientationRaw
      : null;

  return {
    localTakenAt,
    exifOffsetMinutes,
    gpsUtcMs,
    latitude,
    longitude,
    altitude: latitude === null ? null : altitude,
    heading: latitude === null ? null : heading,
    orientation,
    cameraMake: str(r.Make),
    cameraModel: str(r.Model),
  };
}
