# 09 - The live demo (frontend)

This note describes the site in `web/`: what it shows, why it looks the way it does, what its data can and cannot show, how to run and test it, and where it falls short.
The backend and deployment are in [08-live-demo-architecture.md](08-live-demo-architecture.md); the data format is in [`web/SCHEMA.md`](../web/SCHEMA.md) and [07-replay-data.md](07-replay-data.md).

The first version was a map with a side panel, and it looked too basic next to what other people had built for the same assignment. This version keeps the same data and the same honesty rules and makes the work explorable:
you can watch a drive, see how far each GPS reading sits from the matched road, compare the pipeline stages and the model families, and read how the method works. The design and the code are mine; I looked at another project only to see what kind of interaction was worth having.

## Pages

The header has six links, a status dot for the API and the theme switch, and every page has its own hash URL.

| Page | URL | What it is |
|---|---|---|
| Replay | `#/replay/<trip>` | The full-viewport map and the drive replay. Old `#trip=<id>` links still work and are rewritten to the new form. |
| Compare | `#/compare` | Pipeline stages, the ten trips one by one, the opposite-direction share of the errors, and the five model families. |
| How it works | `#/how` | The step-by-step explainer. It is its own module (`web/src/explainer/`) and is loaded only when this page opens. |
| Method | `#/method` | An interactive pipeline diagram, the settings and evidence for each stage, who built what, the limits and future work. |
| System | `#/system` | What is deployed and whether it answers right now: live API health, the endpoint table, the architecture, build facts, and an honest note on how the demo works. |
| Source | the repository | A link out. |

### System, and the status dot

A recruiter with two minutes should be able to see that the frontend and the backend are really deployed. So the header carries a dot that is driven by a real `GET /api/health`: when the page opens, once a minute while the tab is visible, and on demand.
Green with a circle means it answered `status: ok` in under 2.5 s, and the tooltip reads "Replay API live, 11 trips, data version <v>" (the parts the answer lacks are left out). Amber with a triangle means it answered but said something other than ok, sent something unexpected, or took longer than 2.5 s.
Red with a square means no answer. The label changes with the shape and the colour, so colour is never the only cue. The dot links to the System page.

The System page shows the same check in full (status, mode, trips, data version, round-trip time and when it finished), a table with a `HEAD` request to each public endpoint (only the status and time are read), and the chain browser, web app on Vercel, Python FastAPI function on Vercel, precomputed replay data.
It says plainly that there is no database: the data is JSON files shipped inside the function. It lists the build commit and branch only when Vercel provided them (`VERCEL_GIT_COMMIT_SHA` and `VERCEL_GIT_COMMIT_REF`, injected with Vite's `define`); a local build shows its build time and says it has no commit.
The "How this demo works" note repeats the honesty rules in plain words: it replays saved results, it matches nothing live, and the dataset is credited (the footer line is unchanged).

### Replay

The map fills the window. Three floating panels sit on it and each collapses: **Trips** (a thumbnail of every trip's true route, drawn from the trip's own geometry, with its strict accuracy), **Layers** (the legend and the toggles in one list) and **Title block** (the numbers for the open trip).
A toolbar has the guided tour, the before and after switch, zoom, the shortcut help and the data credit. A playback bar sits at the bottom.

* **Drive replay.** A vehicle arrow, pointing along the direction of travel, moves along the trip. GPS fixes appear as the vehicle passes them. The bar reads out fixes shown, distance driven, elapsed time and speed (from the `speed_mps` field).
  Play, pause, step, four speeds (0.5x to 4x), a scrubber that is a real `<input type="range">`, and keyboard shortcuts (the `?` button lists them). The heading comes from the GPS fixes on either side of the current time.
* **The matched route is revealed with the drive.** This needs care, because the data has no route per moment. The client maps each GPS fix to the nearest place on PathSnap's saved route, moving only forward along the route, and draws the route up to that place.
  It is a visual reveal of a saved result. Nothing is computed live. The Layers panel has "Show the whole PathSnap route" for anyone who would rather not see it build up, and the note under it says what the reveal is.
* **Snap lines.** A thin line joins each revealed fix to the nearest point on PathSnap's route, found with a spatial grid. The bar shows the median and the maximum of these distances so far (for the default trip, a median of about 4.5 m and a maximum of 36.8 m).
  This measures how far the readings sit from the final route. It is not an error measure, and it does not say which readings were right.
* **Before and after.** A divider you drag (or move with the arrow keys). The matched route is drawn only on one side.
* **Guided tour.** Seven steps that fly the map to what each one is about and dim the rest: the noisy GPS, the matched route, the true route, the biggest run of opposite-direction arcs on this trip, the snap lines, what the numbers mean, and a link to the explainer.
  The tour is built from the loaded trip. A trip without a prediction (the training example) gets a shorter tour, and a trip with no opposite-direction arcs gets a short step saying so instead of a fly-to.
* **Dark theme.** "Night chart" is a second palette, not an inverted page. It follows `prefers-color-scheme` the first time, is remembered in `localStorage` (inside a try/catch, because some browsers block it), and is set before the first paint by `public/theme-init.js`,
  which is a separate file so the Content-Security-Policy does not need an inline script.
* **On a phone** (under 760 px wide) the map fills the screen, the playback bar sits under it, and the three panels become a bottom sheet with Trips, Layers and Numbers tabs.

### Compare

* **Pipeline stages.** 86.3% accuracy for the classifier alone, 88.9% with the HMM, repair unchanged at 88.9%; continuity 76.8%, 90.4%, 99.0%. The text says that 99.0% is connected by construction.
* **Trip by trip.** A dumbbell chart, one row per trip, one mark per stage. Accuracy has two marks (classifier and HMM) because repair never changes which road a point is matched to, so showing a third would imply a gain that does not exist.
  Continuity has three. The axis runs from 60% to 100% and says so. Hover or focus a row for every number; click or press Enter to open the trip in the replay.
* **Opposite-direction share.** About 40% of the wrong points pooled over the ten trips sit on the reverse twin of a true road. Per trip it ranges widely, and the mean of the ten shares (29.4%) is a different average, which the page says.
* **Five model families.** Read from `results/five_model_comparison.csv` through `/api/models`. The page keeps the two scopes apart, because mixing them was an easy mistake to make:
  the *cross-validation* columns are trip-grouped cross-validation on the 80 training trips, which is where the families were compared; the *student-test* columns are the same fitted models on the 10 student-test trips, which were held out from training but were also used to choose the HMM settings, so they are a development result.
  The student-test Top-1 column is not the 86.3% "classifier alone" figure (that one is the tuned HistGradientBoosting model's pointwise accuracy). The route-continuity column is the HMM plus repair route when that model supplies the probabilities, and sits at 99.0% to 99.3% for every family because repair joins gaps by construction.
  The families land within 0.04 macro F1 of each other, which is the point: the classifier was not the place to look for large gains.

### Method

The pipeline is a row of seven stages (GPS points, candidate roads, twelve features, classifier, HMM and Viterbi, connectivity repair, matched route). Hover, tap or tab to a stage for what it does, its settings (K = 10, sigma = 25 m, beta = 50 m, the 400 m cutoff) and the evidence for it, each with a link to the document in this repository it comes from.
The 4 by 5 sigma and beta grid is shown as a table whose cells are shaded and also carry their numbers, so shade is never the only cue.

The "who built what" block copies `docs/05-interview-guide.md` and adds nothing to it. Saatwik: ML architecture, model comparison and tuning, and the HMM and Viterbi decoder. The data audit, candidate generation, features and EDA, the FastAPI backend, the Streamlit interface and the maps were my teammates'.
Limits and future work are listed with the same plainness as in `docs/06-methodology-audit.md`. The main future item is direction-aware decoding, which targets the main remaining error and needs the course dataset to retrain and test.

## Honesty rules the page keeps

* **No per-point right or wrong.** The saved maps do not say which individual GPS points were matched correctly, so every point is the same colour and the snap lines are the same colour whatever their length. Correctness exists only for route arcs (`pred.arc_class`).
  Class 2 ("off route") includes the shortest-path bridge arcs from repair, so it is not purely wrong guesses.
* **Nothing is computed live.** There is no route per moment, no candidate roads per point, no classifier-only route and no other algorithm's route in the data, so none is drawn. The page says "Replay of saved results. Live matching needs the course dataset, which is not published." at all times.
* **Development result, not a blind test.** The ten student-test trips guided the choice of HMM settings. Compare and Method both say so, and the accuracy is described as lenient (a point is right when its road is anywhere on the true route).
* **Connected is not correct.** Continuity is shown next to accuracy and described as a weaker claim. Its bars are hatched.
* **Missing means missing.** A field the data lacks shows an em dash (and "not in the data" to a screen reader), never zero or `NaN`. A chart with an absent stage leaves the mark out.
* **Sampling is stated.** GPS points are every 2nd to 7th for long trips and the road network is mostly a sample; the legend and a note say so.
* **Attribution is unchanged.** The footer line and the "Data credit" popover both use `DATA_ATTRIBUTION_LINE` from `src/lib/content.ts`. `web/api/data/ATTRIBUTION.md` records that the dataset origin is inferred, not confirmed by course staff.

## Design

The look is still a survey plan sheet by day and becomes a night chart by night.

* **A neatline round the map**, with ticks at round latitudes and longitudes labelled along the edges, a north arrow and a scale bar. They are drawn on a canvas that follows the view, so the labels are the real coordinates of the edge.
* **A title block for the numbers**: hairline rows, figures right-aligned in tabular numerals, a heavy rule between sections.
* **A ruler for the scrubber**, with ticks every 2% and every 10%.
* **Two carriageways.** Both routes are directed (the data holds one arc per direction), so each is drawn a few pixels to the right of its direction of travel, with chevrons on the true route and on twin arcs. The twin visibly sits on the other side of the same road, pointing the other way. The offset is a drawing choice and the page says so.
* **Type.** Overpass for the sheet and Source Serif 4 for the explanatory sentences, both from npm packages and served from the same origin, Latin subset only.
* **Colour.** Route colours are from the Okabe-Ito set, with a lighter variant of each for the dark theme, and the route classes also differ by line style (solid, edged with chevrons, dashed), so colour is never the only cue.
  The basemap is desaturated, and inverted and dimmed in the dark theme, so the overlay reads against it. No other tile provider is used.
* **Floating panels with square corners and ruled edges**, not cards with shadows. Structure comes from rules.
* **Motion answers an action.** Nothing animates by itself. The replay starts on its own once, when the bare address is opened (not a link to a particular trip), unless the system asks for reduced motion; after that it waits for Play.

Contrast, computed in `web/tests/misc.test.ts` (WCAG relative luminance). Graphics need 3:1 and text 4.5:1.

| Colour | Use | Light (on `#f2efe9`) | Dark (on `#0f1a22` to `#2a343c`) |
|---|---|---|---|
| on-route PathSnap line | `#0b3a5e` / `#e3f2fb` | 10.3 | 11.1 to 15.4 |
| reverse-twin line | `#d55e00` / `#ff9330` | 3.4 | 5.7 to 7.9 |
| off-route dashes | `#9b3f7b` / `#e69cc8` | 5.4 | 6.0 to 8.4 |
| true route (full strength) | `#0072b2` / `#56b4e9` | 4.5 | 5.5 to 7.6 |
| vehicle in the dark theme | `#f0e442` | not applicable | 9.6 to 13.3 |
| body text | | 15.1 | 15.3 |
| secondary text | | 6.8 | 8.6 |

The yellow GPS dots are not readable by their fill; they are readable by their dark outline. I checked ratios, not the page with a colour-blindness simulator, and I did not test with real users.

## How it is built

* Vite, React 19, TypeScript in strict mode. Leaflet 1.9 with OpenStreetMap raster tiles; no other runtime service, no CDN, no analytics, no third-party font host. The Content-Security-Policy in `web/vercel.json` is unchanged.
* **Canvases over Leaflet, outside React.** `src/map/MapStage.ts` owns the map and four canvases the size of the map (network, matched route, live layer with GPS points, snap lines and vehicle, and the neatline). Leaflet moves the tiles; the canvases are redrawn on move, zoom and resize, and the live ones on every replay frame.
  React is not involved per frame: `src/lib/engine.ts` holds the replay clock, the stage subscribes to it, and React gets a snapshot about ten times a second for the readouts.
* **The tiles are filtered once, not every frame.** A CSS `filter` on the tile pane made the browser re-filter all tiles whenever a canvas above them changed, which halved the frame rate in a software-rendered browser (28 against 60 frames a second on the largest trip).
  `src/map/tiles.ts` draws each tile into a canvas through the same filter when it loads. If the browser's canvas has no `filter`, the CSS filter is the fallback.
* **Snap and reveal.** `src/lib/route.ts` builds a grid over PathSnap's route in a local metre frame and answers nearest-point queries by searching outward ring by ring; a brute-force version is in the tests as the reference. The reveal mapping is monotone,
  so the matched route never runs backwards while the vehicle goes forward, with a search window that grows with the gap between fixes.
* **Decode once.** `src/lib/decode.ts` validates a trip file, resolves arcs against the node table, drops the reverse duplicate of every grey road and projects everything to normalised Web Mercator.
* **Lazy.** The index loads first and the open trip next; other trips load in the background only to draw their thumbnails (and not at all when the browser asks to save data). Compare, Method and the explainer are separate chunks loaded when their page opens.
* States: loading, an error that names the failing URL with a retry, an empty state, and a `<noscript>` message. If the basemap tiles cannot load, the page says so and the overlay still draws in the right place.
* The explainer is mounted from `src/views/HowView.tsx` as `const HowItWorks = lazy(() => import('../explainer'))` and rendered `<HowItWorks theme={theme} />` with `theme` equal to `'light'` or `'dark'`. It must be the default export of `web/src/explainer/index.tsx`.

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

In production the Python function serves the same five URLs (`/api/health`, `/api/trips`, `/api/trips/<id>`, `/api/summary`, `/api/models`) and the Vite plugin is not part of the build. Vercel: root directory `web`, build `npm run build`, output `dist`.

## Tests

`npm run test` runs 230 tests (Vitest, Testing Library, jsdom, no network):

* decoding, the formatters, summary and model decoding, including absent fields;
* the nearest-point grid against brute force on random data, the monotone reveal mapping, heading, the trail and the replay engine (fake timers), the tour steps including the cluster finder, and hash routing with the old links;
* the charts with missing stages, the method page's figures checked against the saved data files so a number cannot drift, and the "who built what" text;
* components, and the whole app with a fake API and a fake map (first screen, error and retry, lazy loading, aborting, training trip, tour, snap toggle, keyboard replay, navigation, theme choice and a blocked `localStorage`);
* the dev API plugin including a path-traversal attempt, and the contrast ratios above for both themes.

The Python side adds tests for `/api/models` and for the data builder's checks of the model comparison (`tests/test_web_api.py`, `tests/test_replay_data.py`).

The map itself is not tested in jsdom (it needs a layout engine). `web/tests/browser_check.py` is an optional check that drives the built page in a real Chrome through Playwright
(`python web/tests/browser_check.py http://127.0.0.1:4173 [screenshot-dir]`): it times decode of the largest trip, replays it at 4x with every layer on and measures the frame rate and the paint cost, tries Space, the arrow keys and Tab, opens the tour, switches and keeps the theme, opens every page, and checks that nothing but OpenStreetMap tile hosts is contacted.
In my sandbox the largest trip (00000076, 220 KB) decoded in 9 to 17 ms, replayed at 60 frames a second with a mean paint of 0.4 to 0.7 ms, and a pan with redraw took about 17 ms per step. These are one sandbox's numbers with software rendering, not a benchmark, and I did not test on a real phone.

## Size

Production build: the main JavaScript is 447 KB raw, **139 KB gzipped** (React, Leaflet and the app); Compare is 4.8 KB gzipped and Method 4.6 KB, loaded on demand. CSS is 44 KB, 13.6 KB gzipped. Two Latin-subset font files, 40 KB and 51 KB.
The explainer is a separate chunk of 21 KB gzipped (and 5 KB of CSS), loaded when How it works opens. All the JavaScript together is about 173 KB gzipped, against the budget I set of about 220 KB.

## Limits

* I looked at the site in headless Chrome at 1440 by 900, 390 and 360 wide, in both themes. The sandbox could not reach OpenStreetMap, so in my screenshots the basemap was a generated stand-in tile. I have not seen the real basemap under the overlay, and the filters and colours on it are tuned without it.
* Screen-reader behaviour comes from native elements and ARIA (the replay readouts have a polite live region), checked by tests and by reading the markup. I did not use a screen reader.
* The reveal mapping can be wrong where the route doubles back on itself near the vehicle, because the nearest point on the route may belong to the other pass. The window that only moves forward limits this and does not remove it.
* The panels float over the map and can cover part of the route if you pan. Each collapses.
* The lane offset is constant in pixels, so at low zoom the two sides of a street are drawn further apart than they are on the ground.
* Tiles use the `a`, `b`, `c` subdomains of tile.openstreetmap.org because the Content-Security-Policy allows `https://*.tile.openstreetmap.org`, which does not match the bare host. A free public tile server also has a usage policy; this is a low-traffic portfolio page.
* The five model families page reports numbers from a CSV I copied in; I did not rerun the models.
* Latin characters only: other scripts fall back to the system font.
