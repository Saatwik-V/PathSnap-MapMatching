# UI redesign

Plan written after reading the app and screenshotting every section at 1440x900 and 390x844, before any code changed. Results, measurements and the final rating are at the bottom.

## Audit of the old UI: 4/10

The engineering under it is good (real data, honest caveats, canvases outside React, tests). The first two minutes are not.

What a first-time visitor cannot work out:

* **What the thing does.** The bare address opens straight onto a street map and starts a 45-second timed film. On the first frame there is one caption, a green box saying "294 readings so far" and a few faint yellow rings. Nothing on screen shows the problem (GPS off the road) large enough to see.
* **What to look at after skipping.** Eight regions compete: headline, story button, pipeline panel, layer chips, scoreboard, an 11-card trip strip, transport bar, and a tour toast that covers the route.
* **What the big number means.** The largest figure on screen is "99.4% right so far", a running count early in one trip. The whole-trip 93.9% is small text under it, and the lenient definition is smaller text in another panel.
* **What the colours mean.** Seven layer chips are the only legend.

Where navigation fails:

* Six text links of equal weight, plus Guide, theme and a status dot. Replay, How it works and Method all sound like "explain it".
* At 390 px the nav is cut off after "How it". Method, System and Source are reachable only by swiping a bar that does not look swipeable.
* The "precomputed replay" notice is missing from the phone's first screen.

Clutter: the trip strip (a fifth of the desktop screen for something used occasionally), two separate guided things (story and tour), and a toast asking for a third.

## Information architecture

| Section | Hash | Holds | Why |
|---|---|---|---|
| Story (home) | empty, `#/story` | the problem, the four stages on one real trip, the scoreboard, how to run it | a recruiter never has to choose anything |
| Map | `#/replay/<trip>` | the existing interactive replay, decluttered | the thing to play with once the idea is in place |
| Compare | `#/compare` | unchanged content | interviewer depth |
| Method | `#/method`, `#/how` | pipeline, settings, evidence; the toy explainer is reached from here | "How it works" and "Method" were one idea with two links |
| System | `#/system` | unchanged content | proof it is deployed |

Old links (`#trip=<id>`, `#/replay/<id>`, `#/how`) keep working. The replay notice moves into the header, so it is on every page at every width.

## The story, beat by beat

One trip, one stretch of it, the same dots from start to finish. That continuity is the idea: the visitor watches the same readings get reinterpreted.

| # | Beat | Single signature effect | What the effect explains |
|---|---|---|---|
| 1 | GPS wanders | the readings land one by one in their recorded order | this scatter is all the receiver gives |
| 2 | Several roads fit | a magnifier on the inspected reading nearest the pointer, with its saved candidate roads and probabilities | why "nearest road" cannot work |
| 3 | The classifier guesses alone | springs pull each dot to the road it picked; wrong ones turn orange | each point decides by itself |
| 4 | The whole trip decides (HMM) | the same springs re-target to the HMM's picks and the route draws | neighbours must agree |
| 5 | Gaps get joined (repair) | the bridge arcs draw in | repair changes the route, never the accuracy |
| 6 | Proof | the figures for a chosen trip roll to their values; trip tiles with real shapes | the numbers, per trip, with their limits |
| 7 | Look underneath | none (quiet screen) | how to run it, and links to depth |

The stretch is picked by code: the window of 24 shown readings of trip 76 where the HMM recovers most of what the classifier got wrong. That is cherry-picking by construction, so the page says so next to the drawing and puts the whole-trip figures beside it.

No beat has two moving effects. Scrolling is native: the drawing is `position: sticky` and an IntersectionObserver reads which step is in view. Nothing intercepts the wheel, the scrollbar or the keys.

With reduced motion, data saver or a device reporting 2 GB of memory or less, every beat draws its end state at once. If a canvas cannot be created the text, figures and SVG trip shapes still tell the story.

## Design tokens

**Identity: the magenta line.** Aircraft GPS units and aeronautical charts draw the computed route in magenta. It is what this project produces, it is nobody else's palette here (not green, cobalt, teal or dark gold), and it replaces the old road-sign green.

| Token | Day | Night | Use |
|---|---|---|---|
| paper | `#f4f5f8` | `#141126` | page |
| ink | `#1d1832` | `#efedf8` | text |
| route (magenta) | `#a3125f` | `#ffd1ea` | PathSnap's answer, and the only accent |
| truth (blue) | `#0072b2` | `#56b4e9` | the reference route |
| wrong side (orange) | `#d55e00` | `#ff9330` | right street, wrong direction |
| GPS (yellow, ink outline) | `#f2c400` | `#f2c400` | raw readings |

Type: **Archivo** (variable width and weight) for headlines and figures, because chart titling is wide and figures can widen as they grow without a second family. **Overpass** (already in the app, drawn from highway lettering) for everything else. Source Serif 4 and Barlow Condensed are removed.

Space: 4 px base (4, 8, 12, 16, 24, 40, 64, 96). Motion: 160 ms for control feedback, 420 ms for panels, figures roll for 900 ms with `cubic-bezier(0.2, 0.7, 0.2, 1)`; dot springs are stiffness 90, damping 14 (settles in about 0.7 s with one small overshoot).

## Dependencies

| Change | Licence | Size | Why |
|---|---|---|---|
| add `@fontsource-variable/archivo` | OFL-1.1 (font licence, free to self-host) | one Latin woff2, 103 kB | display and figures |
| remove `@fontsource-variable/source-serif-4`, `@fontsource/barlow-condensed` | OFL-1.1 | fewer font files | replaced |
| JavaScript libraries added | none | 0 | springs are about 30 lines; scroll steps are IntersectionObserver; 2D canvas needs no WebGL |

## Risks and how each is tested

| Risk | Test |
|---|---|
| The chosen stretch misleads | the choice is a pure function with a unit test; its label states how it was chosen |
| Twin roads share geometry, so a wrong snap looks right | arcs are offset to their driving side; unit test on the offset; screenshot review |
| Story slows first paint | Leaflet moves out of the first chunk; Lighthouse on the built page |
| Canvas jank on phones | 24 dots on one canvas, loop stops when settled; frame rate measured in Chrome with 4x CPU throttle (not a real phone) |
| Redesign breaks behaviour | the existing suite stays; selectors change only where an element moved |
| Contrast | the palette tests recompute WCAG ratios for both themes; Lighthouse accessibility |

## Critique of this plan, and what was cut

* **Cut: ripple or distortion over the GPS noise.** It would move dots away from where the receiver put them. Decoration pretending to be data.
* **Cut: liquid glass refraction.** An SVG displacement filter over live map tiles costs frames and hurts reading. Panels get a plain blur behind a 92% fill.
* **Cut: magnetic buttons.** A control that moves as you reach for it is harder to hit. Buttons keep a small press spring.
* **Cut: a separate hero illustration or a big percentage hero.** The hero is the first beat itself: real readings landing.
* **Cut: width animation on every number.** Only the four stage figures roll.
* **Cut: the tour toast** and the autoplaying film on first visit. The Story page does that job; both remain available on the map by button.
* **Cut later: the 45-second film and 8-step tour on the map.** They duplicated the story and were removed together with the scroll story (see the note at the end).
* Default-looking things rejected: eyebrow labels, numbered section markers outside the real pipeline order, identical card grid for everything (the trip tiles vary in size with trip length), gradient washes.

## What the build does with the data

No result, replay file or ML code changed. `web/scripts/trip-facts-plugin.ts` derives two things from `web/api/data` at build time (`virtual:trip-facts`): each trip's outline as an SVG path, and wrong and wrong-direction counts per stage over the ten trips. `web/src/lib/scene.ts` picks and projects the story stretch at load time. The sampled road network in the data is too sparse to read as a map at this zoom, so the story draws only the roads considered near the three inspected readings.

## A claim from the brief that the data does not support

The classifier's mistakes are **not** mostly the opposite direction of the right road.

| Stage | Wrong readings, ten trips | Of which opposite direction |
|---|---|---|
| Nearest road | 8,876 | 5,144 (58.0%) |
| Classifier alone | 2,875 | 738 (25.7%) |
| + HMM | 2,393 | 960 (40.1%) |

The HMM removes scattered wrong picks but raises opposite-direction readings from 738 to 960. The page states the measured figures.

## Removed last: one accessory

The pulsing orange "try me" dots on the map controls. Up to three looped at once and said nothing the "Try this" chip did not.

## Before and after

| | Before | After |
|---|---|---|
| First screen, desktop | ![](assets/ui-redesign/before-first-screen-desktop.jpg) | ![](assets/ui-redesign/after-first-screen-desktop.jpg) |
| Map, desktop | ![](assets/ui-redesign/before-map-desktop.jpg) | ![](assets/ui-redesign/after-map-desktop.jpg) |
| First screen, 390 px | ![](assets/ui-redesign/before-first-screen-mobile.jpg) | ![](assets/ui-redesign/after-first-screen-mobile.jpg) |
| Map, 390 px | ![](assets/ui-redesign/before-map-mobile.jpg) | ![](assets/ui-redesign/after-map-mobile.jpg) |

## Measurements

Production build served by `vite preview` on a MacBook Air M4, not the Vercel deployment.

| Lighthouse | Performance | Accessibility | LCP | CLS |
|---|---|---|---|---|
| Story, mobile | 100 | 100 | 0.9 s | 0.006 |
| Story, desktop | 100 | 100 | 0.2 s | 0.001 |
| Map, mobile | 98 | 100 | 2.0 s | 0.005 |
| Map, desktop | 99 | 100 | 0.4 to 0.9 s | 0.013 |

For comparison, `main` scored 84 to 88 for performance on its front page (mobile, three runs, LCP 3.7 to 4.3 s).

* axe (WCAG 2 A and AA): no violations on the six pages, both themes, 1440 and 390 px. No console errors, no horizontal scroll.
* Keyboard: every Tab stop on the five sections showed a focus style and was not covered, at both widths. PageDown moves through the story; on the phone size it skips beats, because each press is taller than a step.
* Frame rate while scrolling the story: 60 fps with 4x CPU throttle in desktop Chrome, at phone and laptop sizes. **Not measured on a real phone.**
* Tests: 297 web tests and 391 Python tests pass (1 skipped: needs the raw course files), eslint, tsc, ruff and mypy are clean, `tests/browser_check.py` passes.
* The Python suite was run on a clean export. In a checkout with a local `venv/` folder, one test fails because it reads every `.py` file under the repository, including the environment's.

## Rating: 7/10

The first screen now shows the problem on real data, the numbers carry their limits, and it is fast. It is not higher because:

* The story draws one road stretch with little around it. It reads as a diagram more than a place.
* The stretch is picked to flatter the HMM (0 of 24 wrong afterwards). The page says how it was picked, but the picture is still the best case.
* Candidates exist for only three readings in the stretch, so the magnifier has three stops.
* Resolved afterwards: the film and the guide on the map are gone.
* The map page is still dense, and the trip tiles are a wall of small shapes on a phone.
* On a phone the candidate table starts partly below the fold.
* The walkthrough video in the README still shows the old interface.
* The display font adds 103 kB.

## Later change: one section at a time

The scroll story was replaced by six sections shown one screen at a time, with a tab row, Back and Next, and the same drawing of one real stretch. Reasons: a scroll story can only be watched, and the sections can be played with. What a visitor can now do: pick any of the ten held-out trips, watch the readings arrive again, point at a ringed dot for its candidate roads, step through the wrong picks of a stage, flip the drawing between the classifier, the HMM and the repair, and open any trip from the scores. Each section is a browser history entry (`#/story/<section>`), so Back, a touchpad two-finger swipe, the phone's back gesture and the arrow keys all move between them; a swipe or sideways scroll to the right goes back, to the left goes on. The film and the guide on the map were removed in the same change. Still true: the stretch is chosen to show the HMM at its best, and sideways input has been tested with synthetic events, not on a real touchpad.
