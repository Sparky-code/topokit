# Changelog

## 0.3.2 (2026-12-17)

- README: install from npm (`npm install topokit`); vendoring is now the alternative.

## 0.3.1 (2026-12-14)

- Licensed under the Apache License 2.0 (was MIT), with a NOTICE file that copies must carry. Earlier versions (up to 0.3.0) remain under MIT. First version on npm.

## 0.3.0 (2026-12-13)

The map code the apps share, in one place. Everything new is additive; nothing in 0.2.0 changes behaviour.

- `services`: `createGeoServices` sets up routing, matching, elevation and place lookups from one plain-JSON setup: your own servers, then Stadia Maps, then the public servers. A service a server refuses (401/403) moves on for good; a server that is down or overloaded (network, timeout, 5xx, 429) is skipped for that request. A commercial app (`use: 'commercial'`) is never sent to a provider whose terms forbid it. Returns the combined `credits`/`attribution` and developer `cautions`. `geoConfigFromEnv` reads the setup from environment variables.
- `basemaps`: OpenStreetMap, OpenFreeMap (Liberty, Bright, Positron) and Stadia (Outdoors, Alidade Smooth, Alidade Smooth Dark) base maps as settings for Leaflet or MapLibre, plus `selfHostedBasemap` (PMTiles or TileJSON) and `maplibreSource`. Refuses a base map the app's licence does not allow.
- `providers`: each provider's terms (commercial use, light-use servers, credit, policy link, date checked), `checkUse`, and credit helpers.
- `routing`: travel modes (`costingFor`) and `routeStops`, which routes between stops in batches, narrows down to the stop with no road, tries a wider search, and caches sections (in memory or a database); `budget` limits how many new legs one call asks for. From Photo Route's `routeLegs` and Gridfinit's `routeMissingLegs`.
- `mercator`: Web Mercator conversions, metres per pixel, `fitCamera` and `panCamera`.
- `georef`: placing a map picture from the place names on it (`fitLabels`, `solveTransform`, `refineToPath`), from Photo Route.
- `elevation`: clients for Open Topo Data (an open-source server you run yourself) and Open-Meteo (free, or a paid plan by key); `samplePath`, `fillElevation`, `elevationGain`, `heightAt`. `services` takes `selfHosted.elevation` (asked first) and `selfHosted.credits` for your own data, and `providers` has the Terrain Tiles and SRTM credits.
- `formats`: `toGpx` (several segments, any creator and activity type) and `parseGpx` (GPX 1.0 and 1.1 tracks, routes and waypoints; no DOM needed).
- The clients take `headers` (for your own servers behind a login), and `isUnavailable(err)` joins `isRefusal(err)`. The Nominatim client's interval is documented as 0-able for your own instance.

## 0.2.0 (2026-12-13)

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
