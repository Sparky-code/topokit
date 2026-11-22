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

Extracted from two apps that had grown the same code: the geometry, photo and
Nominatim pieces come from Photo Route, the EXIF and capture-time handling
from Gridfinit, with the best of both merged.

## License

MIT
