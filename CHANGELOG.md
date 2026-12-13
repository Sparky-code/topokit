# Changelog

## 0.2.0 (unreleased)

Clients for the map services the apps share, each pointed at a server by its address. Built from Photo Route's Stadia work.

- `valhalla`: `createValhallaClient` with `route`, `match` (trace_route / map matching) and `height` (elevation, split into chunks). Defaults to the public FOSSGIS server; uses Stadia Maps' paths when `baseUrl` is `https://api.stadiamaps.com`, and takes `paths` for other servers. Answers come back as `[lat, lon]` legs plus the joined path.
- `pelias`: `createPeliasClient` with `search` and `reverse` for Stadia Maps' geocoding (the default) or your own Pelias server. Returns the same `Place` and `Address` shapes as the Nominatim client. Also exports `placeOf` and `addressOf`.
- All three clients now reject with an `HttpError` that carries the HTTP `status` and the server's message; `isRefusal(err)` is true for 401/403, for falling back to another server. Nominatim's error messages are unchanged.

## 0.1.1 (2026-11-22)

- `buildStops` now infers the stop `key`/`pointIds` type from the points' `id` (it came out as `unknown` in TypeScript).

## 0.1.0 (2026-11-22)

First release, extracted from Photo Route and Gridfinit.

- `geometry`: `haversine`, `cumulative`, `pathLength`, `nearestOnPath`, `distanceToPath`, `removeBacktracks`, `simplify`, `simplifyIndices`, `bbox`.
- `photos`: `buildStops`, `insertIndexForTime`, `photoBudget`, `thinPhotos`.
- `time`: `normalizeExif`, `resolveCaptureTime`, `EXIFR_OPTIONS`, and the parsing/formatting helpers. GPS-derived offsets are now also checked against the photo's longitude (wrapping round the antimeridian). `OffsetTimeDigitized` is read as a fallback. exifr's decimal `latitude`/`longitude` are used when raw GPS tags are absent.
- `formats`: `decodePolyline`, `decodePolyline6`, `encodePolyline`.
- `nominatim`: `createNominatimClient` with `search` and `reverse`.
