// Ported from gridfinit src/lib/capture-time.test.ts and exif.test.ts.
import { describe, expect, it } from "vitest";
import {
  dmsToDecimal,
  formatOffset,
  isPlausibleOffsetForLongitude,
  normalizeExif,
  localDay,
  offsetOptions,
  parseExifDateTime,
  parseGpsUtc,
  parseOffset,
  resolveCaptureTime,
} from "../src/time.js";

describe("parseExifDateTime", () => {
  it("converts EXIF colons to ISO wall clock", () => {
    expect(parseExifDateTime("2025:09:14 18:22:05")).toBe("2025-09-14T18:22:05");
  });
  it("rejects placeholders and impossible dates", () => {
    expect(parseExifDateTime("0000:00:00 00:00:00")).toBeNull();
    expect(parseExifDateTime("2025:02:30 10:00:00")).toBeNull();
    expect(parseExifDateTime("    ")).toBeNull();
    expect(parseExifDateTime(new Date())).toBeNull();
  });
});

describe("parseOffset", () => {
  it("parses signed offsets", () => {
    expect(parseOffset("+02:00")).toBe(120);
    expect(parseOffset("-09:30")).toBe(-570);
    expect(parseOffset("+0545")).toBe(345);
    expect(parseOffset("Z")).toBe(0);
  });
  it("rejects nonsense", () => {
    expect(parseOffset("+15:00")).toBeNull();
    expect(parseOffset("+02:07")).toBeNull();
    expect(parseOffset("2")).toBeNull();
  });
});

describe("parseGpsUtc", () => {
  it("accepts array and string time stamps", () => {
    const expected = Date.UTC(2025, 8, 14, 16, 22, 5);
    expect(parseGpsUtc("2025:09:14", [16, 22, 5])).toBe(expected);
    expect(parseGpsUtc("2025:09:14", "16:22:05.00")).toBe(expected);
  });
  it("returns null when either part is missing", () => {
    expect(parseGpsUtc(undefined, [1, 2, 3])).toBeNull();
    expect(parseGpsUtc("2025:09:14", undefined)).toBeNull();
  });
});

describe("resolveCaptureTime", () => {
  const local = "2025-09-14T18:22:05";

  it("prefers the EXIF offset", () => {
    const r = resolveCaptureTime({ localTakenAt: local, exifOffsetMinutes: 120, gpsUtcMs: null }, 0);
    expect(r.takenAtSource).toBe("EXIF_OFFSET");
    expect(r.utcOffsetMinutes).toBe(120);
    expect(r.takenAt?.toISOString()).toBe("2025-09-14T16:22:05.000Z");
  });

  it("derives the offset from the GPS clock, snapped to 15 minutes", () => {
    // GPS is 40 seconds off the camera clock; offset still resolves to +02:00.
    const gps = Date.UTC(2025, 8, 14, 16, 21, 25);
    const r = resolveCaptureTime({ localTakenAt: local, exifOffsetMinutes: null, gpsUtcMs: gps }, null);
    expect(r.takenAtSource).toBe("GPS_CLOCK");
    expect(r.utcOffsetMinutes).toBe(120);
  });

  it("ignores a stale GPS fix that implies an impossible offset", () => {
    const stale = Date.UTC(2025, 8, 12, 0, 0, 0);
    const r = resolveCaptureTime({ localTakenAt: local, exifOffsetMinutes: null, gpsUtcMs: stale }, -300);
    expect(r.takenAtSource).toBe("DEFAULT_OFFSET");
    expect(r.utcOffsetMinutes).toBe(-300);
  });

  it("falls back to the project's camera-clock offset", () => {
    const r = resolveCaptureTime({ localTakenAt: local, exifOffsetMinutes: null, gpsUtcMs: null }, -240);
    expect(r.takenAtSource).toBe("DEFAULT_OFFSET");
    expect(r.takenAt?.toISOString()).toBe("2025-09-14T22:22:05.000Z");
  });

  it("treats the wall clock as UTC when nothing is known", () => {
    const r = resolveCaptureTime({ localTakenAt: local, exifOffsetMinutes: null, gpsUtcMs: null }, null);
    expect(r.takenAtSource).toBe("UNKNOWN");
    expect(r.utcOffsetMinutes).toBeNull();
    expect(r.takenAt?.toISOString()).toBe("2025-09-14T18:22:05.000Z");
  });

  it("orders photos across a border by real time, not wall clock", () => {
    // Lisbon 10:00 (+01:00) happens after Madrid 10:30 (+02:00).
    const lisbon = resolveCaptureTime({ localTakenAt: "2025-06-01T10:00:00", exifOffsetMinutes: 60, gpsUtcMs: null }, null);
    const madrid = resolveCaptureTime({ localTakenAt: "2025-06-01T10:30:00", exifOffsetMinutes: 120, gpsUtcMs: null }, null);
    expect(lisbon.takenAt!.getTime()).toBeGreaterThan(madrid.takenAt!.getTime());
  });

  it("returns nulls when there is no capture time", () => {
    const r = resolveCaptureTime({ localTakenAt: null, exifOffsetMinutes: 60, gpsUtcMs: null }, 0);
    expect(r).toEqual({ takenAt: null, localTakenAt: null, utcOffsetMinutes: null, takenAtSource: null });
  });
});

describe("helpers", () => {
  it("groups by local day", () => {
    expect(localDay("2025-09-14T23:59:59")).toBe("2025-09-14");
    expect(localDay(null)).toBeNull();
  });
  it("formats offsets", () => {
    expect(formatOffset(120)).toBe("UTC+02:00");
    expect(formatOffset(-570)).toBe("UTC−09:30");
    expect(formatOffset(null)).toBe("unknown zone");
  });
  it("lists every quarter-hour offset from −12 to +14", () => {
    const opts = offsetOptions();
    expect(opts[0]).toBe(-720);
    expect(opts.at(-1)).toBe(840);
    expect(opts).toContain(345);
  });
});


describe("dmsToDecimal", () => {
  it("converts DMS with hemisphere refs", () => {
    expect(dmsToDecimal([64, 8, 47.52], "N")).toBeCloseTo(64.1465, 4);
    expect(dmsToDecimal([21, 56, 24], "W")).toBeCloseTo(-21.94, 4);
    expect(dmsToDecimal(-33.5, "S")).toBe(-33.5);
  });
});

describe("normalizeExif", () => {
  const iphone = {
    Make: "Apple",
    Model: "iPhone 15 Pro\0\0",
    Orientation: 6,
    DateTimeOriginal: "2025:09:14 18:22:05",
    OffsetTimeOriginal: "+00:00",
    GPSLatitude: [64, 8, 47.52],
    GPSLatitudeRef: "N",
    GPSLongitude: [21, 56, 24],
    GPSLongitudeRef: "W",
    GPSAltitude: 12.5,
    GPSAltitudeRef: 0,
    GPSImgDirection: 271.3,
    GPSDateStamp: "2025:09:14",
    GPSTimeStamp: [18, 22, 4],
  };

  it("extracts everything from a typical phone photo", () => {
    const n = normalizeExif(iphone);
    expect(n.localTakenAt).toBe("2025-09-14T18:22:05");
    expect(n.exifOffsetMinutes).toBe(0);
    expect(n.gpsUtcMs).toBe(Date.UTC(2025, 8, 14, 18, 22, 4));
    expect(n.latitude).toBeCloseTo(64.1465, 4);
    expect(n.longitude).toBeCloseTo(-21.94, 4);
    expect(n.altitude).toBe(12.5);
    expect(n.heading).toBe(271.3);
    expect(n.orientation).toBe(6);
    expect(n.cameraModel).toBe("iPhone 15 Pro");
  });

  it("treats 0,0 as no GPS and drops dependent fields", () => {
    const n = normalizeExif({ ...iphone, GPSLatitude: 0, GPSLongitude: 0 });
    expect(n.latitude).toBeNull();
    expect(n.altitude).toBeNull();
    expect(n.heading).toBeNull();
  });

  it("negates altitude below sea level", () => {
    expect(normalizeExif({ ...iphone, GPSAltitudeRef: 1 }).altitude).toBe(-12.5);
  });

  it("reads BYTE tags in the Uint8Array shape exifr returns with raw values", () => {
    // Verified against exifr 7 output for a crafted JPEG.
    expect(normalizeExif({ ...iphone, GPSAltitudeRef: new Uint8Array([1]) }).altitude).toBe(-12.5);
    expect(normalizeExif({ ...iphone, GPSAltitudeRef: new Uint8Array([0]) }).altitude).toBe(12.5);
  });

  it("handles photos with no EXIF (e.g. from messaging apps)", () => {
    const n = normalizeExif(undefined);
    expect(n.localTakenAt).toBeNull();
    expect(n.latitude).toBeNull();
    expect(n.cameraMake).toBeNull();
  });
});

describe("merged behaviour from route (Photo Route)", () => {
  // Route's EXIF cases, expressed through normalizeExif + resolveCaptureTime.
  const T0 = Date.UTC(2026, 9, 31, 8, 30, 0);
  const resolve = (raw: Record<string, unknown>, def: number | null = null) =>
    resolveCaptureTime(normalizeExif(raw), def);

  it("uses a recorded EXIF offset as is", () => {
    const r = resolve({ DateTimeOriginal: "2026:10:31 09:30:00", OffsetTimeOriginal: "+01:00", latitude: 51.5, longitude: -0.12 });
    expect(r.takenAt?.getTime()).toBe(T0);
    expect(r.takenAtSource).toBe("EXIF_OFFSET");
    expect(r.utcOffsetMinutes).toBe(60);
  });

  it("infers the zone from GPS time, keeping the camera clock", () => {
    const r = resolve({
      DateTimeOriginal: "2026:10:31 09:30:20", GPSDateStamp: "2026:10:31", GPSTimeStamp: [8, 29, 55],
      latitude: 51.5, longitude: -0.12,
    });
    expect(r.takenAt?.getTime()).toBe(T0 + 20000);
    expect(r.takenAtSource).toBe("GPS_CLOCK");
    expect(r.utcOffsetMinutes).toBe(60);
  });

  it("does not trust a stale GPS time implying a zone implausible for the longitude", () => {
    // Wall 09:30, GPS 01:00 → +08:30: a real zone, but not in London.
    const r = resolve(
      { DateTimeOriginal: "2026:10:31 09:30:00", GPSDateStamp: "2026:10:31", GPSTimeStamp: [1, 0, 0], latitude: 51.5, longitude: -0.12 },
      -300,
    );
    expect(r.takenAtSource).toBe("DEFAULT_OFFSET");
    expect(r.takenAt?.getTime()).toBe(T0 + 6 * 3600000);
  });

  it("without zone information falls back to the default, then unknown", () => {
    expect(resolve({ DateTimeOriginal: "2026:10:31 09:30:00" }, 60).takenAt?.getTime()).toBe(T0);
    const unknown = resolve({ DateTimeOriginal: "2026:10:31 09:30:00" });
    expect(unknown.takenAtSource).toBe("UNKNOWN");
    expect(unknown.utcOffsetMinutes).toBeNull();
    expect(normalizeExif({ latitude: 0, longitude: 0 }).latitude).toBeNull();
    expect(resolve({ DateTimeOriginal: "0000:00:00 00:00:00" }).takenAt).toBeNull();
  });

  it("reads exifr's decimal latitude/longitude when raw GPS tags are absent", () => {
    const n = normalizeExif({ latitude: 51.5, longitude: -0.12 });
    expect(n.latitude).toBe(51.5);
    expect(n.longitude).toBe(-0.12);
  });

  it("falls back to OffsetTimeDigitized before OffsetTime", () => {
    expect(normalizeExif({ OffsetTimeDigitized: "+02:00", OffsetTime: "+01:00" }).exifOffsetMinutes).toBe(120);
    expect(normalizeExif({ OffsetTime: "+01:00" }).exifOffsetMinutes).toBe(60);
  });
});

describe("isPlausibleOffsetForLongitude", () => {
  it("accepts political zones near solar time", () => {
    expect(isPlausibleOffsetForLongitude(60, -0.12)).toBe(true); // London in summer
    expect(isPlausibleOffsetForLongitude(480, 75.99)).toBe(true); // Kashgar on Beijing time
    expect(isPlausibleOffsetForLongitude(510, -0.12)).toBe(false); // +08:30 in London
  });

  it("wraps round the antimeridian", () => {
    expect(isPlausibleOffsetForLongitude(14 * 60, -157.4)).toBe(true); // Kiritimati, UTC+14 at 157°W
    expect(isPlausibleOffsetForLongitude(-11 * 60, 179.9)).toBe(true);
  });
});
