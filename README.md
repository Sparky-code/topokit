# topokit

Small, dependency-free geodata tools for apps that work with places, photos,
tracks and maps. Written in TypeScript, shipped as plain ES modules that run
in browsers (no bundler needed) and Node 20+.

The map-service clients work against the public OpenStreetMap servers,
[Stadia Maps](https://stadiamaps.com/), or servers you run yourself, chosen by
address. Each provider's terms are built in: a commercial app is kept away
from the ones that do not allow it, and every service says what credit to show.

## Modules

**Data and maths**

| Module | What it does |
|---|---|
| `topokit/geometry` | Great-circle distance, path length, nearest point on a path, Douglas-Peucker `simplify`, backtrack removal, bounding boxes |
| `topokit/photos` | Turn geotagged photos into stops: merge same-spot photos, slot photos in by time, thin a large batch to the ones that matter |
| `topokit/time` | Normalize raw EXIF (from [exifr](https://github.com/MikeKovarik/exifr)) and resolve when a photo was really taken: EXIF offset → GPS clock (sanity-checked against longitude) → a default offset |
| `topokit/formats` | Encoded polylines (precision 5 or 6); GPX writing (`toGpx`) and reading (`parseGpx`: tracks, routes, waypoints) |
| `topokit/mercator` | Web Mercator: positions to map pixels and back, metres per pixel, the camera that fits a box in a frame |
| `topokit/georef` | Place a map picture (a screenshot) on Earth from the place names on it, and nudge the placement onto the street network |
| `topokit/elevation` | Sample a route evenly, fill gaps, add up the climb; clients for [Open Topo Data](https://www.opentopodata.org/) (open source, run your own) and [Open-Meteo](https://open-meteo.com/) |

**Map services**

| Module | What it does |
|---|---|
| `topokit/services` | One setup for routing, matching, elevation and place lookups: your own servers, then Stadia, then the public ones, within the app's licence |
| `topokit/routing` | Travel modes, and `routeStops`: one routed path per leg between stops, batched, cached, narrowed down when a stop has no road |
| `topokit/basemaps` | Base maps (OpenStreetMap, OpenFreeMap, Stadia, your own tiles) as settings for Leaflet or MapLibre, with their credit |
| `topokit/providers` | Each provider's terms: commercial use, light-use servers, the credit to show, a link to the policy |
| `topokit/valhalla` | A [Valhalla](https://valhalla.github.io/valhalla/) client: route, match, height |
| `topokit/pelias` | A [Pelias](https://pelias.io/) geocoder client (Stadia's, or your own), in the same shapes as the Nominatim client |
| `topokit/nominatim` | A polite [Nominatim](https://nominatim.org/) client: one request per second, cached, per-instance queue |

Conventions: positions are `[lat, lon]` in degrees (MapLibre's `[lon, lat]`
is offered where it is needed), distances in metres, times in epoch
milliseconds (UTC). Boxes are GeoJSON order `[west, south, east, north]`.

## Map services in one setup

```ts
import { createGeoServices, geoConfigFromEnv } from 'topokit/services';
import { routeStops } from 'topokit/routing';

const geo = createGeoServices({
  use: 'commercial', // or 'personal' (the default)
  userAgent: 'my-app/1.0 (https://example.org)',
  selfHosted: { valhalla: 'https://valhalla.example.org', pelias: 'https://pelias.example.org/v1' },
  stadia: { apiKey: process.env.STADIA_API_KEY, paidPlan: true },
});
// …or from environment variables: createGeoServices(geoConfigFromEnv())

const legs = await routeStops(geo.routing, stops, { mode: 'hike' });
const { path } = await geo.routing.match(roughLine, { costing: 'bicycle' });
const heights = await geo.elevation(path);
const [place] = await geo.places.search('Hallgrímskirkja');

footer.innerHTML = geo.attribution; // credit for every provider that may answer
console.info(geo.cautions);          // providers left out, and light-use servers in use
```

Each service is asked of your own servers first, then Stadia, then the public
servers (FOSSGIS's Valhalla and OpenStreetMap's Nominatim), using only those
the setup names and the app's `use` allows. When a server refuses a service
(HTTP 401/403) it is not asked for that service again; when it is down or
overloaded (network error, timeout, 5xx, 429) that request goes to the next
one. An answer such as "no route between these points" is final.

`routeStops` sends as many stops at once as the server takes (`maxStops`,
default 10), narrows down when one stop has no road near it, tries a wider
search, and only then draws that leg straight with `failed: true`. Give it a
`cache` (a `Map`, or anything with `get` and `set`, such as a table) and it
asks only for the legs that changed. On a shared public server, add
`spacingMs: 1100`; to route a little at a time (a background job), give a
`budget` and the rest come back `pending`.

### Fully open source

Everything can run on open-source servers over open data: Valhalla
(routing, matching, and elevation from the free Terrain Tiles via
`valhalla_build_elevation`), Pelias or Nominatim (places), Open Topo Data
(elevation from SRTM, EU-DEM and others) and your own tile server. Point
`selfHosted` at them, set `publicServers: false` and `openMeteo: false`, and
add your data's credit (`credits: PROVIDERS['terrain-tiles'].credits`).
Open data still asks to be credited; only the usage limits go away.

The setup is plain JSON, so a server can send it to the browser. Read
[`src/services.ts`](src/services.ts) for every option, and `geoConfigFromEnv`
for the environment variables.

## Base maps

```ts
import { basemap, availableBasemaps, maplibreSource, selfHostedBasemap } from 'topokit/basemaps';

// MapLibre, a ready-made style
const map = basemap('openfreemap-liberty', { use: 'commercial' });
new maplibregl.Map({ container: 'map', style: map.style });

// Leaflet
const osm = basemap('osm');
L.tileLayer(osm.raster.url, { maxZoom: osm.raster.maxZoom, attribution: osm.attribution });

// Your own tile server, in a style you build
const own = selfHostedBasemap({ tiles: 'pmtiles://https://maps.example.org/region.pmtiles', glyphs: 'https://maps.example.org/fonts/{fontstack}/{range}.pbf' });
style.sources.basemap = maplibreSource(own);

availableBasemaps({ use: 'commercial' }); // what this app may use
```

`basemap` throws when the app's `use` does not allow the provider (Stadia's
free plan, for example, is non-commercial), so the choice is made at start-up.

## Licences and credit

[`topokit/providers`](src/providers.ts) records, for each provider: whether
commercial use is allowed (`yes`, `paid-plan` or `no`), whether its servers
are for light use only, the credit it asks for, and a link to its terms with
the month the entry was last checked. Terms change: read the provider's own
policy before you rely on an entry, and open an issue when one is out of date.

All the data underneath is © OpenStreetMap contributors under the
[Open Database Licence](https://www.openstreetmap.org/copyright), whichever
server it comes from.

## More examples

```ts
import { buildStops } from 'topokit/photos';
import { EXIFR_OPTIONS, normalizeExif, resolveCaptureTime } from 'topokit/time';
import { parseGpx, toGpx } from 'topokit/formats';
import { fitCamera } from 'topokit/mercator';
import { bbox } from 'topokit/geometry';

// When was this photo taken, and which photos make a stop?
const exif = normalizeExif(await exifr.parse(file, EXIFR_OPTIONS));
const { takenAt } = resolveCaptureTime(exif, /* default offset, minutes */ null);
const stops = buildStops(photos.map((p) => ({ id: p.id, lat: p.lat, lon: p.lon, time: p.time })));

// GPX in and out
const { tracks } = parseGpx(await file.text());
const gpx = toGpx(points, { name: 'Morning run', type: 'running', creator: 'my-app' });

// Frame a route in a 1080 × 1350 picture
const { lngLat, zoom } = fitCamera(bbox(path), 1080, 1350, { padding: 40, maxZoom: 14 });
```

Nominatim forbids autocomplete: call `search` on an explicit action (Enter, a
button), not on every keystroke, and share one client (or one
`createGeoServices`) across your app.

## Installing

```sh
npm install topokit
```

Node 20 or later, or any modern browser through a bundler. topokit has no
dependencies.

Apps that would rather not depend on npm can carry a committed, built copy
instead:

```sh
# in this repo
npm run vendor -- ../my-browser-app/public/vendor/topokit   # no build step: import from vendor/topokit/*.js
npm run vendor -- ../my-node-app/vendor/topokit             # then: "topokit": "file:vendor/topokit"
```

The copy includes `VENDORED.md` with the version and commit.

## Development

```sh
npm install
npm test          # vitest
npm run typecheck
npm run build     # dist/ (ESM + .d.ts)
```

Releases are git tags (`v0.3.2`), published to npm from the tag. See [CHANGELOG.md](CHANGELOG.md).

## Origins

Extracted from apps that had grown the same code: Photo Route (geometry,
photos, the routing, geocoding and screenshot-placement code), Gridfinit
(EXIF and capture times, map framing) and AnyMaps (self-hosted tiles), with
the best of each merged.

## License

[Apache License 2.0](LICENSE). Use it, change it and sell what you build
with it, including in closed software. Keep the licence and the
[NOTICE](NOTICE) file with any copy you pass on, and mark the files you
change. The licence also gives you any patent rights contributors hold over
their contributions.

The map data and services topokit talks to have their own terms; see
[Licences and credit](#licences-and-credit).
