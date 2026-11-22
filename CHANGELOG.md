# Changelog

## 0.1.0 (2026-11-22)

First release, extracted from Photo Route and Gridfinit.

- `geometry`: `haversine`, `cumulative`, `pathLength`, `nearestOnPath`, `distanceToPath`, `removeBacktracks`, `simplify`, `simplifyIndices`, `bbox`.
- `photos`: `buildStops`, `insertIndexForTime`, `photoBudget`, `thinPhotos`.
- `time`: `normalizeExif`, `resolveCaptureTime`, `EXIFR_OPTIONS`, and the parsing/formatting helpers. GPS-derived offsets are now also checked against the photo's longitude (wrapping round the antimeridian). `OffsetTimeDigitized` is read as a fallback. exifr's decimal `latitude`/`longitude` are used when raw GPS tags are absent.
- `formats`: `decodePolyline`, `decodePolyline6`, `encodePolyline`.
- `nominatim`: `createNominatimClient` with `search` and `reverse`.
