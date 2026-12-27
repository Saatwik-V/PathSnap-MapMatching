# 09 - The replay page (frontend)

This note describes the page in `web/`: what it shows, why it looks the way it does, what its data can and cannot show, how to run and test it, and where it falls short.
The backend and deployment are in [08-live-demo-architecture.md](08-live-demo-architecture.md); the data format is in [`web/SCHEMA.md`](../web/SCHEMA.md) and [07-replay-data.md](07-replay-data.md).

## What the page shows

The first screen is the map, with a trip already loaded (00000007, the one the README also uses). On the map you see:

* the road network in grey (a random sample for 8 of the 10 test trips and the training trip, and the page says "sampled" in the legend and in a note);
* the raw GPS points, all one colour;
* the **true route** as a pale blue band;
* the **PathSnap route** on top of it, in three styles: solid navy where it is on the true route, solid orange with a white edge and direction chevrons where it uses the **reverse-direction twin**
  of a true road, and dashed plum where it is off the route altogether.

Above the map is a one-line reading of those colours and the label "Replay of saved results. Live matching needs the course dataset, which is not published." It is always visible.

Beside the map is a panel with two tabs:

* **This trip**: strict and direction-agnostic accuracy, the three pipeline stages (classifier alone, plus HMM and Viterbi, plus connectivity repair) with accuracy and continuity, repairs, and where the errors are.
  Every figure uses the field names in `SCHEMA.md`. Accuracies are fractions and continuities are already percentages, and the formatters are separate so the two cannot be mixed up.
  A field that is missing shows an em dash (and "not in the data" to a screen reader), never `NaN` or a guess.
* **All ten trips**: the pipeline as a small SVG chart (86.3% classifier alone, 88.9% with the HMM, continuity 76.8%, 90.4% and 99.0%, all written out), the caveats, the error split, and a trip-by-trip table that opens a trip.

Under the map is the replay bar, a trip selector in the header (a native `<select>`, with previous and next buttons), and a footer with the repository, the documentation, the OpenStreetMap credit and a data line.

## Design

I wanted it to look like what it is: a survey plan sheet, not a dashboard. Map matching is a surveyor's problem (which road was this point really on?), so I borrowed from survey drawings.

* **A neatline round the map.** The map has a ruled border with ticks at round latitudes and longitudes, labelled along the edges, plus a north arrow and a scale bar. These are drawn on a canvas that follows the view, so the labels are the real coordinates of the edge.
* **A title block for the numbers.** The side panel is ruled like a drawing's title block: hairline rows, figures right-aligned in tabular numerals, a heavy rule between sections.
* **A ruler for the scrubber.** The replay scrubber is a ruler with ticks every 2% and every 10%. It is a real `<input type="range">` underneath.
* **Two carriageways.** Both routes are directed (the data holds one arc per direction), so I draw each a few pixels to the right of its direction of travel, like the two sides of a street, with chevrons on the true route and on twin arcs.
  The twin visibly sits on the other side of the same road, pointing the other way, which is the whole point of the error. This offset is a drawing choice and the page says so. It is not in the data.
* **Type.** Overpass (a variable font derived from Highway Gothic, the US road-sign face) for everything on the sheet, and Source Serif 4 for the explanatory sentences. Both come from npm packages and are served from the same origin, Latin subset only.
* **Colour.** Drafting-film grey ground, ink linework. Route colours are from the Okabe-Ito colour-blind-safe set, and the classes also differ by line style (solid, edged with chevrons, dashed), so colour is never the only cue.
  The basemap is desaturated with a CSS filter so the overlay reads against it.
* **Two small things that carry meaning.** A training trip's status line is hatched, because hatching is how drawings mark "not for use". The continuity bars in the chart are hatched too, because continuity is the weaker claim.
* **No cards, no shadows, square corners.** Structure comes from rules.

Contrast, computed by `tests/misc.test.ts` (WCAG relative luminance) against OpenStreetMap's land colour `#f2efe9`:

| Colour | Use | Ratio |
|---|---|---|
| `#0b3a5e` | on-route PathSnap line | 10.3 |
| `#d55e00` | reverse-twin line | 3.4 |
| `#9b3f7b` | off-route dashes | 5.4 |
| `#0072b2` | true route (drawn at 38% opacity as a band, so this is its full-strength value) | 4.5 |
| `#17232d` on `#f7f9f8` | body text | 15.1 |
| `#46555f` on `#f7f9f8` | secondary text | 7.3 |

The yellow GPS dots are about 1.15:1 against the map on their own. They are readable because of their dark outline (13.9:1), not their fill. The twin orange is just above the 3:1 line for graphics, which is why it has a white edge.
I checked ratios, not the page with a colour-blindness simulator, and I did not test with real users.

## What the data can and cannot show

* **No per-point right or wrong.** The saved maps do not store which individual GPS points PathSnap got right, so every point is the same colour. Correctness exists only for route arcs (`pred.arc_class`).
  Class 2 ("off route") includes the shortest-path bridge arcs from connectivity repair, so it is not purely wrong guesses.
* **The route is whole.** There is no route per moment. The replay reveals GPS points in time order (the `t` field) and the route stays fully drawn. The page says this next to the scrubber.
* **Only a sample of GPS points** (every 2nd to 7th for long trips) and, mostly, **a sample of the road network**.
* **Nothing is live.** The page cannot take a new trip.
* **Accuracy is lenient and the ten trips are a development result.** These caveats are on the summary tab, not hidden in this note.
* **The training trip** has a true route, GPS points and a network and nothing else. It appears in the selector under "Training example, not counted in accuracy" and the page shows no accuracy figure for it.

## Replay

Elapsed time is trip seconds. At 1x the whole trip takes about 24 seconds, whatever its length; 0.5x, 2x and 4x scale that. The clock is a pure function (`src/lib/replay.ts`) and the hook only calls `setState` when the number of revealed points changes.
The scrubber is in GPS points, so the arrow keys step one point. A trip always opens fully revealed and paused, so the first view is the complete picture. Nothing starts by itself.
With `prefers-reduced-motion`, the map does not animate (it never does: zoom animation is off) and playback, which is still only on request, repaints four times a second instead of every frame.

## How it is built

* Vite, React 19, TypeScript in strict mode. Leaflet 1.9 with OpenStreetMap raster tiles; no other runtime service, no CDN, no analytics, no third-party font host.
* **One canvas layer instead of Leaflet's per-path renderer.** `src/map/TripOverlay.ts` draws the network, both routes and the chevrons on a static canvas (redrawn when the view or a toggle changes) and the GPS points on a second one
  (redrawn on every replay step). I wrote it because the lane offset, the chevrons and the point-by-point replay need drawing code Leaflet's polylines do not offer, and because it keeps the work obvious.
* **Decode once.** `src/lib/decode.ts` validates a trip file, resolves arcs against the node table, drops the reverse duplicate of every grey road (the network lists both directions) and projects everything to normalised Web Mercator.
  Drawing is then a multiply and a subtract per point. Arcs outside the view are skipped.
* **Lazy and cached.** `/api/trips` loads first, one trip loads when it is selected, and decoded trips are kept in memory. Switching aborts the request in flight and a late answer cannot overwrite a newer choice (tested).
  The summary loads only when its tab is opened.
* The selected trip is in the URL hash (`#trip=00000052`), so a link opens a trip.
* States: a loading state, an error state that names the failing URL and offers a retry, and a `<noscript>` message. The map area has a fixed height, so nothing shifts when data arrives.
  If the basemap tiles cannot load, the page says so and the overlay still draws in the right place.
* Attribution: `src/lib/content.ts` holds the data line. `web/api/data/ATTRIBUTION.md` records that the dataset origin is inferred (not confirmed by course staff), so the footer credits the Kubicka et al. dataset, says the points and arcs are subsampled, and gives the CC BY-SA 4.0 licence with links.
  and names no external dataset or licence. There is a `TODO(attribution)` there to update when the status is confirmed.

## Run it

```bash
cd web
npm ci
npm run dev        # http://localhost:5173 ; /api/* is served from web/api/data by a small Vite plugin, no Python needed
npm run build      # type-check, then production build into web/dist
npm run preview    # serves the build, with the same /api plugin
npm run test
npm run lint
npm run typecheck
```

In production the Python function serves the same four URLs and the Vite plugin is not part of the build. Vercel: root directory `web`, build `npm run build`, output `dist`.

## Tests

`npm run test` runs 96 tests (Vitest, Testing Library, jsdom, no network):

* decoding: arcs from nodes, direction, zero-length arcs, bad indices, `arc_class` handling (valid, absent, wrong length, invalid values), `t` then `idx` then order for the clock, absent metrics, the training trip, and all 11 saved trip files;
* formatters: fraction versus percentage, refusing the wrong unit, the field-name rule from `SCHEMA.md`;
* the replay clock and the hook (fake timers): opens paused, restarts at the end, speed, seeking, trip change, reduced motion;
* components: the selector (groups, no accuracy for the training trip, keyboard), the metrics panel with full, partial, empty and training data, the legend, the summary and chart, the scrubber's spoken value;
* the app with a fake API: first screen, error and retry, lazy loading, caching, aborting, a malformed trip file;
* the dev API plugin, including a path-traversal attempt, and the contrast ratios in the table above.

The map itself is not tested in jsdom (it needs a layout engine). `web/tests/browser_check.py` is an optional check that drives the built page in a real Chrome through Playwright
(`python web/tests/browser_check.py http://127.0.0.1:4173 [screenshot-dir]`): it measures decode and draw time for the largest trip, checks that nothing but OpenStreetMap tile hosts is contacted, and tabs through the controls.
On my machine the largest trip (00000076, 220 KB) decoded in about 11 ms and drew in 7 to 18 ms, and a pan with redraw took about 25 to 30 ms per step including the wait for the next frame.
Those are one laptop-class sandbox's numbers, not a benchmark. I did not test on a real phone.

## Size

Production build: JavaScript 414 KB raw, **127 KB gzipped** (React, Leaflet and the app); CSS 31 KB, 10.7 KB gzipped; two Latin-subset font files, 40 KB and 51 KB. The whole `dist` folder is about 550 KB.

## Limits

* I looked at the page in headless Chrome at desktop and phone widths. The sandbox could not reach OpenStreetMap, so in my screenshots the basemap was a plain stand-in tile. I have not seen the real basemap under the overlay, and the basemap filter and legend overlay are tuned without it.
* Screen-reader behaviour comes from native elements and ARIA, checked by tests and by reading the markup. I did not use a screen reader.
* The legend floats over the lower left of the map on wide screens. The map is framed to keep the trip clear of it, but if you zoom or pan, it can cover part of the route. It collapses.
* The lane offset is constant in pixels, so at low zoom the two sides of a street are drawn further apart than they are on the ground.
* Tiles use the `a`, `b`, `c` subdomains of tile.openstreetmap.org because the Content-Security-Policy in `web/vercel.json` allows `https://*.tile.openstreetmap.org`, which does not match the bare host.
  OpenStreetMap's own guidance prefers the bare host, so if I later change the policy I should change the tile URL with it. A free public tile server also has a usage policy; this is a low-traffic portfolio page.
* Latin characters only: other scripts fall back to the system font.
