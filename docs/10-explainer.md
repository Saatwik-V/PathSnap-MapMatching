# 10 - The "How it works" explainer

The replay page shows what the real pipeline already produced. It cannot show *how* the method works, because the model needs the course dataset, which is not public. So I wrote a small interactive
explainer that runs the same family of method on a made-up road network, entirely in the browser. This note says what each part shows, how it relates to the real code, and what I simplified.
The component is `web/src/explainer/index.tsx` (default export `HowItWorks`), the logic is in `web/src/lib/hmm/`, and the tests are in `web/tests/explainer/`.

**The page always says, next to the map: "Toy network, not a real map. The method is the same family as the real pipeline."** Nothing here is a result of the real pipeline. The only real figures on
the page (86.3% and 88.9% accuracy, 76.8% / 90.4% / 99.0% continuity, K = 10, sigma = 25 m, beta = 50 m, the 400 m cutoff, the 12 features) are copied from [GUIDE.md](GUIDE.md),
[06-methodology-audit.md](06-methodology-audit.md) and `pathsnap_config.py`, and the page says so.

## The toy

* A 600 m by 390 m street grid, one diagonal, a **dual carriageway** (two one-way roads 26 m apart, running in opposite directions, with a short splay at each end) and a junction where the diagonal meets three streets. 56 nodes, 124 directed arcs, each
  at most 75 m long.
* Every ordinary street is two arcs, one per direction, with the same two end nodes, drawn on opposite sides of the street (5 m either side of the centre line). That mirrors how the course data describes a street.
* One trip of about 1.25 km at a constant 10 m/s, always exactly on the road it is driving. It uses the eastbound carriageway.
* Noise is independent Gaussian noise on both axes, from a seeded generator (mulberry32 and Box-Muller). The seed fixes one pair of standard normals per second, and sigma only scales them, so dragging the noise slider slides every dot
  along a fixed line instead of re-rolling it, and the same seed always gives the same picture. The sampling slider keeps every n-th second.

## What each step shows

**Start.** A "Start here" card over the map, the four-stage pipeline, and the real settings and results. Nothing moves until the visitor presses *Drive the car*, which releases the fixes one by one (about 14 times faster than real
time). With `prefers-reduced-motion` the button becomes *Show the fixes* and everything appears at once.

**1 Candidates.** Pick a fix (click it or use the slider). The K nearest roads are highlighted with their distance, and a table gives each candidate's distance and the toy's emission, `exp(-d^2 / (2 sigma^2))` with the HMM's
sigma of 25 m (not the noise you set). The panel also says whether the road the car was really on is among the candidates, because if it is not, nothing later can recover it.

**2 Transitions.** For fixes A and B, every candidate-to-candidate transition is a line whose thickness is its score `exp(-|route distance - straight-line distance| / beta)`, beta = 50 m. Hovering a line (or choosing a row in the
table, which is the keyboard route) shows the numbers and draws the route that was measured. A road that cannot be reached within 400 m scores the floor, 0.000001.

**3 Viterbi.** An animated trellis: one column per fix, one node per candidate. Play, pause, step and reset. The forward pass reveals columns and keeps, for each node, its best predecessor and a running log score (brighter is better);
the backtrack then walks the best path from the last column and lights the chosen roads on the map. The nearest-road baseline is drawn beside it (dashed), and rings mark the fixes each method got wrong.

**4 Repair.** A strip of the matched roads, in order. Click one (on the map or in the strip) to take it out and make a gap, then press *Repair*. The gap is bridged by the shortest path on the toy graph, within the 400 m cutoff;
a hole wider than that is left open and counted, as in the real code. The panel shows continuity before and after. I make the gaps by hand because the toy's HMM rarely leaves one.

**5 The direction twin.** The error the real pipeline still makes. See below.

**Scoreboard.** Accuracy of the nearest road and of the HMM as the noise grows, the mean of 24 seeded trips at each of 21 noise levels, computed in the browser for the current sampling gap and K (about half a second, in chunks so
the page stays responsive, cached afterwards). A vertical rule marks the slider and dots mark the current run. Clicking the chart sets the noise. A table with the numbers is under it.

## How the toy relates to the real code

| Part | Real (`hmm_viterbi/viterbi.py` and friends) | Toy |
|---|---|---|
| Candidates | KD-tree over arc midpoints, K = 10, then exact distance | K nearest by exact distance, K up to 10 (default 6, so the trellis stays readable) |
| Emission | classifier probability (12 features, tuned HistGradientBoosting) times `exp(-d^2 / (2 sigma^2))`, sigma = 25 m | the Gaussian term alone, sigma = 25 m |
| Transition | `exp(-abs(d_graph - d_greatcircle) / beta)`, `d_graph` from the **end** of one arc to the **start** of the next (0 for the same arc), 400 m cutoff, floor 1e-6 | same formula, cutoff and floor; see "two route distances" below |
| Decoder | Viterbi in log space, ties keep the first candidate | the same recurrence, tested against brute force |
| Repair | `repair_route_gaps`: splice the shortest path within the cutoff, never change per-point assignments | the same, ported |
| Accuracy | the matched arc is anywhere on the true route (set membership); "ignoring direction" also accepts the reverse twin | the same two definitions |

### Two route distances

The project measures the route distance from the end of one road to the start of the next. That ignores where along each road the fixes sit, so it works when fixes are much closer together than roads are long
(1 Hz GPS, tens of metres between nodes) and degrades when they are not. In the toy, roads are 65 to 75 m long, and with a fix every 40 m that measure breaks down even with no noise (55% on the route at sigma 0, every 4th fix).
So the toy offers both:

* **between the two points on the roads** (the textbook measure, and the toy's default): the distance along the roads from the point on one to the point on the other;
* **end of road to start of next** (the project's code), selectable in Step 2 and Step 5.

I chose the textbook one as the default because with it the toy shows what an HMM is for, and that is a choice about the toy, not a claim about the project. Under the project's measure the toy's HMM is barely better than the nearest road
(see the scoreboard with "Show all three decoders"). I do not know how much of the real data's behaviour this explains and I have not tested the textbook measure on the real pipeline.

### The nearest-road baseline is not the project's baseline

The project compares the HMM with its classifier alone (86.3%), which already sees heading. A bare nearest road is a much weaker baseline, so the gap on the toy scoreboard is far larger than the real +2.5 points. The page says this next to the Viterbi step.

## The direction twin (Step 5)

About 40% of the real pipeline's wrong points (pooled over the 10 test trips; the mean of the per-trip shares is 29%) are the opposite-direction twin of a route arc ([06-methodology-audit.md](06-methodology-audit.md), `results/direction_error_analysis.csv`).
The two directions of a street are separate arcs with the same end nodes, so the route distance from one to the other is 0 m, exactly like staying put. The transition cannot prefer either, and distance barely can.

**The real pipeline does not use direction-aware decoding.** The report lists a direction-aware transition as the next improvement and says plainly it was not built or tested, and that the missing direction signal being the cause is a hypothesis.
(The real classifier does see `heading_error` and `heading_cos`, so the real emission is not blind to direction; the toy's distance-only emission is.) So Step 5 is about *why the error happens*:

* Choosing the project's route distance puts the toy in the regime where twins are free to swap (the button also moves the sampling to every 3rd fix, because of the sparse-fix problem above).
* The toggle "with direction information" multiplies each transition by `exp(-2 (1 - cos theta))`, where theta is the angle between the road's direction and the movement from the previous fix to this one. A road pointing against the motion scores about 0.02 times as much.
  **This term is mine and exists only in the toy.** It gets its direction from the same noisy movement between fixes, so it weakens as noise grows or fixes get sparse, and the scoreboard shows it.
* A browser lists the fixes that landed on a twin, with the numbers for the true road and its twin side by side.

On the toy the effect is clear (at sigma 10 and every 3rd fix, 61% of fixes on the true road under the project's measure against 86% with the term). That is a statement about the toy.

## What I simplified, and what I did not check

* One network, one trip, one kind of noise. Real GPS noise is correlated (drift, bias, urban canyons); the toy's is not.
* No classifier. The toy's emission is distance only, so it cannot show what the 12 features contribute.
* The candidate search uses exact distance, so the real pipeline's known miss (a long road whose midpoint is far from the fix) is not reproduced.
* The accuracy definition is the project's lenient one (set membership). On a loop-free toy route that is the same as being on the right road at some time, so it hides timing errors exactly as the real metric does.
* The scoreboard's 24 seeds are fixed, not chosen by the seed box, so re-rolling the seed does not move the lines.
* I looked at the page in headless Chrome at 1280 and 360 to 390 px wide and read the markup for accessibility. I did not use a screen reader or test on a real phone, and I did not run a colour-blindness simulator.

## Design and accessibility

* Overpass and Source Serif 4 from the app's own font files, Okabe-Ito colours, ruled neatline: the plan sheet of the replay page. A dark "night chart" variant is `theme="dark"`.
  Every colour and font is a CSS variable on `.hw` (`--hw-ink`, `--hw-hmm`, `--hw-base`, `--hw-truth`, ...). Where the host app defines `--paper`, `--ink`, `--navy` and the other tokens of `app.css`, the light theme picks them up.
* Colour is never the only cue: the nearest road is dashed, the HMM is solid, the twin is dotted, wrong fixes get rings of different style, and the readouts carry numbers.
* Every control is a native input or button. The trellis is a focusable, scrollable region; its rows and the fix and transition pickers have keyboard equivalents (a range slider and buttons) because SVG hover targets are pointer-only.
* A polite live region announces the result of each step, debounced so dragging a slider does not read out every pixel.
* `prefers-reduced-motion`: no animated zoom, no CSS transitions, the drive shows all fixes at once, and the Viterbi *Play* button (still only on request) steps four times a second.

## Size and speed

About 20.7 KB gzipped of JavaScript and 5 KB of CSS on top of React. A decode of the whole default trip (candidates, emissions, transitions, Viterbi, baseline) takes about a millisecond; the tests assert a loose bound. Importing it with `React.lazy`
keeps it out of the replay page's first load.

## Tests

`web/tests/explainer/`: PRNG determinism and distribution, emission, transition and direction factor, Viterbi against a hand-computed table and against brute force, backtracking, repair (connected, one-road hole, beyond the cutoff,
assignments untouched), the network (twins, dual carriageway, connected route, true position on the true arc), exactness at sigma 0 for both methods over gaps, K and seeds, the nearest-road baseline, the twin
error and what-if term, the scoreboard and its cache, and component tests for the sliders, seed, drive animation, every step, Viterbi controls, repair, reduced motion and the live region.
