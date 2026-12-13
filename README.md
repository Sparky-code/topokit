# topokit

Small, dependency-free geodata tools for apps that work with places, photos
and tracks. Written in TypeScript, shipped as plain ES modules that run in
browsers (no bundler needed) and Node 20+.

| Module | What it does |
|---|---|
| `topokit/geometry` | Great-circle distance, path length, nearest point on a path, Douglas-Peucker `simplify`, backtrack removal, bounding boxes |
| `topokit/photos` | Turn geotagged photos into stops: merge same-spot photos, slot photos in by time, thin a large batch to the ones that matter |
| `topokit/time` | Normalize raw EXIF (from [exifr](https://github.com/MikeKovarik/exifr)) and resolve when a photo was really taken: EXIF offset → GPS clock (sanity-checked against longitude) → a default offset |
| `topokit/formats` | Encode/decode polylines (precision 5 or 6) |
| `topokit/nominatim` | A polite [Nominatim](https://nominatim.org/) client: one request per second, cached, per-instance queue |
| `topokit/pelias` | Place search and reverse lookups from a [Pelias](https://pelias.io/) geocoder (Stadia Maps by default, or your own), in the same shapes as the Nominatim client |
| `topokit/valhalla` | Routes, map matching and elevation from a [Valhalla](https://valhalla.github.io/valhalla/) server: the public one by default, Stadia Maps, or your own |

Conventions: positions are `[lat, lon]` in degrees, distances in metres,
times in epoch milliseconds (UTC). `bbox` returns GeoJSON order
`[west, south, east, north]`.

## Examples

```ts
import { haversine, simplify } from 'topokit/geometry';
import { buildStops, thinPhotos, photoBudget } from 'topokit/photos';
import { EXIFR_OPTIONS, normalizeExif, resolveCaptureTime } from 'topokit/time';
import { createNominatimClient } from 'topokit/nominatim';

// When and where was this photo taken?
const exif = normalizeExif(await exifr.parse(file, EXIFR_OPTIONS));
const { takenAt, takenAtSource } = resolveCaptureTime(exif, /* default offset, minutes */ null);

// Photos (in time order) → stops
const stops = buildStops(photos.map((p) => ({ id: p.id, lat: p.lat, lon: p.lon, time: p.time })));

// Place lookups that respect Nominatim's usage policy
const geo = createNominatimClient({ userAgent: 'my-app/1.0 (https://example.org)' });
const [place] = await geo.search('Reykjavik');
```

Nominatim forbids autocomplete. Call `search` on an explicit action (Enter, a
button), not on every keystroke, and share one client across your app.

## Map services

Each client takes the server's address, so an app moves between the public
servers, Stadia Maps and its own servers by changing `baseUrl`:

```ts
import { createValhallaClient } from 'topokit/valhalla';
import { createPeliasClient } from 'topokit/pelias';
import { isRefusal } from 'topokit/nominatim';

// Public FOSSGIS server (light use only), Stadia, or your own
const publicRouter = createValhallaClient({ userAgent: 'my-app/1.0 (https://example.org)' });
const stadiaRouter = createValhallaClient({ baseUrl: 'https://api.stadiamaps.com', apiKey: process.env.STADIA_API_KEY });
const ownRouter = createValhallaClient({ baseUrl: 'https://valhalla.example.org' });

const { legs, path } = await stadiaRouter.route([[64.1466, -21.9426], [64.1355, -21.8954]], { costing: 'pedestrian' });
const snapped = await stadiaRouter.match(roughLine, { costing: 'bicycle', trace_options: { search_radius: 60 } });
const heights = await stadiaRouter.height(path); // metres, null where unknown

// Stadia geocoding (the default address), or https://pelias.example.org/v1
const places = createPeliasClient({ apiKey: process.env.STADIA_API_KEY });
const [hit] = await places.search('Hallgrímskirkja');
const { address, town, country } = await places.reverse(64.1417, -21.9266);

// Falling back when a server turns the request away (HTTP 401/403)
try {
  await stadiaRouter.match(roughLine, { costing: 'pedestrian' });
} catch (err) {
  if (!isRefusal(err)) throw err;
  await publicRouter.match(roughLine, { costing: 'pedestrian' });
}
```

The Stadia paths (`/route/v1`, `/map_match/v1`, `/elevation/v1`) are used
automatically when the address is at stadiamaps.com; pass `paths` for a server
laid out differently. From a browser on a domain registered with Stadia, leave
`apiKey` out. Which server to ask, and what to cache, stays with the app: the
Valhalla client remembers nothing, and the Pelias client remembers answers for
its own lifetime. Errors are `HttpError`s with the HTTP `status`.

## Using it in an app (vendored copy)

While topokit is private, apps carry a committed, built copy:

```sh
# in this repo
npm run vendor -- ../route/public/vendor/topokit            # browser app, no build step
npm run vendor -- ../gridfinit/vendor/topokit               # then: "topokit": "file:vendor/topokit"
```

The copy includes `VENDORED.md` with the version and commit. To update an app,
release a new version here, then vendor again.

## Development

```sh
npm install
npm test          # vitest
npm run typecheck
npm run build     # dist/ (ESM + .d.ts)
```

Releases are git tags (`v0.1.0`). See [CHANGELOG.md](CHANGELOG.md).

## Origins

Extracted from two apps that had grown the same code: the geometry, photo,
Nominatim, Pelias and Valhalla pieces come from Photo Route, the EXIF and
capture-time handling from Gridfinit, with the best of both merged.

## License

MIT
