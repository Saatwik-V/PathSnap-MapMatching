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
| 2 | Several roads fit | a lens follows the pointer and shows the saved candidate roads of the nearest inspected reading | why "nearest road" cannot work |
| 3 | The classifier guesses alone | springs pull each dot to the road it picked; wrong ones turn orange | each point decides by itself |
| 4 | The whole trip decides (HMM) | the same springs re-target to the HMM's picks and the route draws | neighbours must agree |
| 5 | Gaps get joined (repair) | the bridge arcs draw in | repair changes the route, never the accuracy |
| 6 | Proof | the figures for a chosen trip roll to their values; trip tiles with real shapes | the numbers, per trip, with their limits |
| 7 | Look underneath | none (quiet screen) | how to run it, and links to depth |

The stretch is picked by code: the window of 40 shown readings where the HMM recovers most of what the classifier got wrong. That is cherry-picking by construction, so the page says so next to the drawing and puts the whole-trip figures beside it.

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
| add `@fontsource-variable/archivo` | OFL-1.1 (font licence, free to self-host) | one Latin woff2 | display and figures |
| remove `@fontsource-variable/source-serif-4`, `@fontsource/barlow-condensed` | OFL-1.1 | three files, about 96 KB | replaced |
| JavaScript libraries added | none | 0 | springs are about 30 lines; scroll steps are IntersectionObserver; 2D canvas needs no WebGL |

## Risks and how each is tested

| Risk | Test |
|---|---|
| The chosen stretch misleads | the choice is a pure function with a unit test; its label states how it was chosen |
| Twin roads share geometry, so a wrong snap looks right | arcs are offset to their driving side; unit test on the offset; screenshot review |
| Story slows first paint | Leaflet moves out of the first chunk; Lighthouse on the built page |
| Canvas jank on phones | at most 40 dots, static layers cached off-screen, loop stops when settled; frame rate measured in Chrome with 4x CPU throttle (not a real phone) |
| Redesign breaks behaviour | the existing suite stays; selectors change only where an element moved |
| Contrast | the palette tests recompute WCAG ratios for both themes; Lighthouse accessibility |

## Critique of this plan, and what was cut

* **Cut: ripple or distortion over the GPS noise.** It would move dots away from where the receiver put them. Decoration pretending to be data.
* **Cut: liquid glass refraction.** An SVG displacement filter over live map tiles costs frames and hurts reading. Panels get a plain blur behind a 92% fill.
* **Cut: magnetic buttons.** A control that moves as you reach for it is harder to hit. Buttons keep a small press spring.
* **Cut: a separate hero illustration or a big percentage hero.** The hero is the first beat itself: real readings landing.
* **Cut: width animation on every number.** Only the four stage figures roll.
* **Cut: the tour toast** and the autoplaying film on first visit. The Story page does that job; both remain available on the map by button.
* **Kept, with doubt: the 45-second film and 8-step tour on the map.** They now duplicate the story. They are tested features, so removing them is the owner's call, not mine.
* Default-looking things rejected: eyebrow labels, numbered section markers outside the real pipeline order, identical card grid for everything (the trip tiles vary in size with trip length), gradient washes.
