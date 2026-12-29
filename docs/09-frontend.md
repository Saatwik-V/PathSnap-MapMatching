# 09 - The live demo (frontend)

This note describes the site in `web/`: what it shows, why it looks the way it does, what its data can and cannot show, how to run and test it, and where it falls short.
The backend and deployment are in [08-live-demo-architecture.md](08-live-demo-architecture.md); the data format is in [`web/SCHEMA.md`](../web/SCHEMA.md) and [07-replay-data.md](07-replay-data.md).

The front page is six sections, one screen at a time (the dots, nearby roads, one dot at a time, the whole trip, joined up, the scores), told on one real stretch of one trip you can change; the map, the comparison, the method and the system status sit behind it. Why it is arranged this way, with the audit of the previous version, is in [UI-REDESIGN.md](UI-REDESIGN.md). The design and the code are mine.

## Pages

The header has five section links and a source link, a status dot for the API, the theme switch and the replay notice. Every page has its own hash URL.

| Page | URL | What it is |
|---|---|---|
| Story | the bare address, `#/story` | The problem and the four stages drawn on a stretch of trip 76, every trip's figures, and how to run it. |
| Map | `#/replay/<trip>` | The full-viewport map and drive replay. Old `#trip=<id>` links still work and are rewritten. |
| Compare | `#/compare` | Pipeline stages, the ten trips one by one, the opposite-direction share of the errors, and the five model families. |
| Method | `#/method` | An interactive pipeline diagram, settings and evidence, who built what, limits. Links to the toy explainer at `#/how`. |
| System | `#/system` | What is deployed and whether it answers right now. |
| Source | the repository | A link out. |

### The Story page

`src/lib/scene.ts` picks the 24 shown readings where the HMM recovers most of what the classifier got wrong, and converts them, their chosen roads and their saved candidates to local metres. The page says how the stretch was chosen. `src/components/story/` draws it on one 2D canvas; dots move between stages with a damped spring, and the loop stops once they settle. Scrolling is native: the drawing is sticky and an `IntersectionObserver` picks the beat. With reduced motion, data saver or 2 GB of memory or less, every beat is drawn finished.

Two facts are derived at build time by `scripts/trip-facts-plugin.ts` from the replay files (the files and their format are unchanged): each trip's outline for the tiles, and wrong and wrong-direction counts per stage summed over the ten trips.

### System, and the status dot

A recruiter with two minutes should be able to see that the frontend and the backend are really deployed. So the header carries a dot that is driven by a real `GET /api/health`: when the page opens, once a minute while the tab is visible, and on demand.
Green with a circle means it answered `status: ok` in under 2.5 s, and the tooltip reads "Replay API live, 11 trips, data version <v>" (the parts the answer lacks are left out). Amber with a triangle means it answered but said something other than ok, sent something unexpected, or took longer than 2.5 s.
Red with a square means no answer. The label changes with the shape and the colour, so colour is never the only cue. The dot links to the System page.

The System page shows the same check in full (status, mode, trips, data version, round-trip time and when it finished), a table with a `HEAD` request to each public endpoint (only the status and time are read), and the chain browser, web app on Vercel, Python FastAPI function on Vercel, precomputed replay data.
It says plainly that there is no database: the data is JSON files shipped inside the function. It lists the build commit and branch only when Vercel provided them (`VERCEL_GIT_COMMIT_SHA` and `VERCEL_GIT_COMMIT_REF`, injected with Vite's `define`); a local build shows its build time and says it has no commit.
The "How this demo works" note repeats the honesty rules in plain words: it replays saved results, it matches nothing live, and the dataset is credited (the footer line is unchanged).

### Map

The map fills the window with the pipeline stages on the left, the scoreboard on the right and the playback bar at the bottom. **Layers and legend** and **Change trip** are folded away until opened.

* **Drive replay.** A vehicle arrow moves along the trip and GPS readings appear as it passes them. Play, pause, step, four speeds, a scrubber that is a real `<input type="range">`, follow, and keyboard shortcuts.
* **The matched route is revealed with the drive.** The data has no route per moment, so the client maps each reading to the nearest place on PathSnap's saved route, moving only forward, and draws up to there. It is a visual reveal of a saved result; nothing is computed live.
* **Stages.** Tapping a stage shows its saved route and per-reading flags and keeps your place in the drive.
* **Inspect.** Click a dot, or press `I`, for the roads it was choosing between; readings whose candidates were saved show probabilities.
* **Before and after.** A divider you drag or move with the arrow keys.
* **No film and no guide.** The 45-second film and the eight-step guide that used to sit on the map are removed: the front page now does that job, and the map is only the map.
* **On a phone** (under 760 px) the scoreboard is a slim strip, the playback bar sits under the map and Stages, Trips and Layers are a bottom sheet.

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

The identity is the magenta line that aircraft GPS units and flight charts use for the computed route: magenta is PathSnap's answer and the only accent. There is a light theme and a night theme. Tokens are listed in [UI-REDESIGN.md](UI-REDESIGN.md).

* **Two carriageways.** Both routes are directed (the data holds one arc per direction), so each is drawn a few pixels to the right of its direction of travel, with chevrons on the true route and on twin arcs. The twin visibly sits on the other side of the same road, pointing the other way. The offset is a drawing choice and the page says so.
* **Type.** Archivo for headlines and figures and Overpass for the rest, both from npm packages and served from the same origin, Latin subset only.
* **Colour.** Route colours are from the Okabe-Ito set, with a lighter variant of each for the dark theme, and the route classes also differ by line style (solid, edged with chevrons, dashed), so colour is never the only cue.
  The basemap is desaturated, and inverted and dimmed in the dark theme, so the overlay reads against it. No other tile provider is used.
* **Panels over the map** are rounded, at least 92% opaque with a blur behind; the scoreboard is solid.
* **Motion answers an action.** On the map nothing animates by itself; the replay waits for Play.

Contrast of the map and text colours is checked by `web/tests/misc.test.ts` (WCAG relative luminance: graphics 3:1, text 4.5:1) for both themes. The yellow GPS dots are read by their dark outline, except at whole-trip zoom where they are drawn small and faint so the route shows through. I checked ratios, not the page with a colour-blindness simulator, and I did not test with real users.

## How it is built

* Vite, React 19, TypeScript in strict mode. Leaflet 1.9 with OpenStreetMap raster tiles; no other runtime service, no CDN, no analytics, no third-party font host. The Content-Security-Policy in `web/vercel.json` is unchanged.
* **Canvases over Leaflet, outside React.** `src/map/MapStage.ts` owns the map and canvases the size of the map (network, matched route, and a live layer with GPS points, snap lines and vehicle). Leaflet moves the tiles; the canvases are redrawn on move, zoom and resize, and the live ones on every replay frame.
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

`npm run test` runs 297 tests (Vitest, Testing Library, jsdom, no network):

* decoding, the formatters, summary and model decoding, including absent fields;
* the nearest-point grid against brute force on random data, the monotone reveal mapping, heading, the trail and the replay engine (fake timers), the tour steps including the cluster finder, and hash routing with the old links;
* the charts with missing stages, the method page's figures checked against the saved data files so a number cannot drift, and the "who built what" text;
* components, and the whole app with a fake API and a fake map (first screen, error and retry, lazy loading, aborting, training trip, tour, snap toggle, keyboard replay, navigation, theme choice and a blocked `localStorage`);
* the dev API plugin including a path-traversal attempt, and the contrast ratios above for both themes.

The Python side adds tests for `/api/models` and for the data builder's checks of the model comparison (`tests/test_web_api.py`, `tests/test_replay_data.py`).

The map itself is not tested in jsdom (it needs a layout engine). `web/tests/browser_check.py` is an optional check that drives the built page in a real Chrome through Playwright
(`python web/tests/browser_check.py http://127.0.0.1:4173 [screenshot-dir]`): it times decode of the largest trip, replays it at 4x with every layer on and measures the frame rate and the paint cost, tries Space, the arrow keys and Tab, goes through the six front-page sections with the buttons, the tabs, Back and a sideways scroll, switches and keeps the theme, opens every page, and checks that nothing but OpenStreetMap tile hosts is contacted.
In my sandbox the largest trip (00000076, 220 KB) decoded in 9 to 17 ms, replayed at 60 frames a second with a mean paint of 0.4 to 0.7 ms, and a pan with redraw took about 17 ms per step. These are one sandbox's numbers with software rendering, not a benchmark, and I did not test on a real phone.

## Size

Production build: the first load is **101 KB gzipped** of JavaScript (React and the Story page) and 10 KB of CSS; the map (Leaflet and its code, 69 KB gzipped) loads when opened; Compare, Method, System and the explainer are their own chunks. Two Latin-subset fonts, 40 KB and 103 KB. Licences are in `web/public/licences/`. Lighthouse figures are in [UI-REDESIGN.md](UI-REDESIGN.md).

## Limits

* I looked at the site in headless Chrome at 1440 by 900, 390 and 360 wide, in both themes. The sandbox could not reach OpenStreetMap, so in my screenshots the basemap was a generated stand-in tile. I have not seen the real basemap under the overlay, and the filters and colours on it are tuned without it.
* Screen-reader behaviour comes from native elements and ARIA (the replay readouts have a polite live region), checked by tests and by reading the markup. I did not use a screen reader.
* The reveal mapping can be wrong where the route doubles back on itself near the vehicle, because the nearest point on the route may belong to the other pass. The window that only moves forward limits this and does not remove it.
* The panels float over the map and can cover part of the route if you pan. Each collapses.
* The lane offset is constant in pixels, so at low zoom the two sides of a street are drawn further apart than they are on the ground.
* Tiles use the `a`, `b`, `c` subdomains of tile.openstreetmap.org because the Content-Security-Policy allows `https://*.tile.openstreetmap.org`, which does not match the bare host. A free public tile server also has a usage policy; this is a low-traffic portfolio page.
* The five model families page reports numbers from a CSV I copied in; I did not rerun the models.
* Latin characters only: other scripts fall back to the system font.
