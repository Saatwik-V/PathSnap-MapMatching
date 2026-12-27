# 11 - Story data: can the saved pipeline be re-run offline?

Question: can the project's saved results be re-derived, stage by stage and fix by fix (nearest road, classifier, HMM, repair), so that the
replay can show a per-point right/wrong flag, stage routes and per-fix candidate scores? This note records what was found, what was
reproduced exactly, and what was not. It has two rounds of evidence. Round 1 had no raw files. Round 2, which replaces round 1's verdict, used the
original course files of all ten student-test trips.

## Verdict

**Yes, for all ten student-test trips.** With the owner's raw files (`.track`, `.nodes`, `.arcs`, `.route`) the project's own pipeline
(`hmm_viterbi.viterbi.prepare_trip_context` and `decode_viterbi`, the committed tuned classifier, unchanged) reproduces **every** saved number
for **10 of 10 trips** (the earlier "2 of 10" verdict is superseded): accuracy, continuity before and after repair, gaps repaired and unrepairable,
wrong points, reverse-twin share, wrong runs, longest wrong run, and the saved PathSnap route arc for arc. So the headline **88.9% with the HMM
(88.8586% unrounded, mean of ten trips)** is now reproducible over all ten trips, not only recorded. Nothing was changed in the algorithm and no number
was altered. One caveat is stated below: the *candidate table* is taken from the saved `results/test_features.csv`, because regenerating it from
the raw files on a different SciPy does not give the same tie order.

## Round 2: the re-run on the raw course files

Inputs (read-only, never committed: `Student folder/` stays git-ignored; the story files record the sha256 of each raw file instead):
`<id>/<id>.track`, `.nodes`, `.arcs`, `.route` for the ten trips.

**Step 1. Does the raw data regenerate the saved candidate table?** `feature_engineering.extract_features.extract_features_for_trip` on the raw files, compared
with `results/test_features.csv`: the geometric features are identical, but not the table. The candidates come from a `cKDTree` query on arc
*midpoints*, and the two directions of a street share one midpoint, so equidistant arcs are returned in an order that depends on the SciPy build
(not on the data). With SciPy 1.18.1 here, the 10 candidates of a fix are in the saved order for only 4% to 65% of the fixes, and as a
set for 89% to 99.5% (the 10th place is a tie between two arcs at the remaining fixes). `candidate_rank` is a classifier feature, so the probabilities move and the numbers drift. The
unmodified end-to-end run from raw files gives, for example:

| Trip | HMM accuracy: saved | from raw with this SciPy | gaps repaired: saved | from raw |
|---|---|---|---|---|
| `00000000` | 0.895326 | 0.895326 (classifier-alone 0.8917 vs saved 0.8933) | 120 | 119 |
| `00000007` | 0.938700 | 0.935746 | 19 | 19 |
| `00000009` | 0.890372 | 0.896092 | 211 | 203 |
| `00000076` | 0.899731 | 0.888291 | 206 | 214 |
| `00000052` | 0.973282 | 0.973282 (exact) | 26 | 26 |

Tuning of tree parameters does not recover the saved order (checked on `00000052`: best 180 of 262 fixes), and no change to the algorithm is allowed here, so
this path is **not** used for publishing. It is evidence that the saved candidate table, not the raw files alone, is what the saved results were computed from.

**Step 2. The saved table is a valid candidate_gen output on the raw files.** `scripts/build_story_data.py` runs the project's `process_trip_candidates`
(unchanged, asked for the 40 nearest midpoints) on the raw files and requires that every saved (fix, arc) row has equal `perp_dist`, `proj_ratio`,
`heading_error`, `arc_length`, `dist_to_start`, `dist_to_end`, `timestamp` and `label_y`, and that the ten saved arcs of each fix have the same
sorted midpoint distances as the ten nearest arcs, so they are a valid choice among equidistant arcs. This holds for all fixes of all ten trips (19,160 fixes).

**Step 3. HMM and repair with the project's own code.** `prepare_trip_context` runs unchanged with its candidate-generation call answered by the saved table (the only
substitution) and everything else from the raw files: the road graph (`load_trip_graph` on `.nodes`/`.arcs`), the great-circle steps (`.track`),
the route (`.route`) and the committed tuned classifier. `decode_viterbi` runs unchanged. Result, against the saved CSVs and maps:

| Trip | Fixes | HMM accuracy | Continuity after / before repair | Gaps repaired / unrepairable | Wrong points | Twin share | Wrong runs (longest) | Repaired route arcs |
|---|---|---|---|---|---|---|---|---|
| `00000000` | 2503 | 0.895326 | 98.6193 / 94.9241 | 120 / 7 | 262 | 0.1221 | 48 (41) | 508 |
| `00000007` | 1354 | 0.938700 | 99.1597 / 98.4479 | 19 / 2 | 83 | 0.7349 | 48 (10) | 239 |
| `00000009` | 1049 | 0.890372 | 100.0000 / 79.8664 | 211 / 0 | 115 | 0.3652 | 36 (45) | 732 |
| `00000040` | 2995 | 0.899499 | 99.4536 / 95.4910 | 131 / 4 | 301 | 0.4585 | 111 (15) | 733 |
| `00000052` | 262 | 0.973282 | 96.9697 / 88.8889 | 26 / 3 | 7 | 0.1429 | 3 (3) | 100 |
| `00000056` | 3958 | 0.923194 | 97.6901 / 87.7938 | 442 / 41 | 304 | 0.1283 | 59 (57) | 1776 |
| `00000065` | 768 | 0.860677 | 99.2337 / 91.9166 | 60 / 2 | 107 | 0.0280 | 16 (61) | 262 |
| `00000076` | 1486 | 0.899731 | 100.0000 / 86.1279 | 206 / 0 | 149 | 0.1611 | 70 (14) | 817 |
| `00000077` | 3911 | 0.762976 | 99.9495 / 91.3555 | 337 / 1 | 927 | 0.6462 | 435 (13) | 1981 |
| `00000091` | 874 | 0.842105 | 98.9822 / 89.5762 | 87 / 4 | 138 | 0.1522 | 28 (45) | 394 |

Every row equals the saved value in `results/hmm_vs_classifier_studenttest.csv` and `results/direction_error_analysis.csv` (accuracy to 6 decimals, continuity to 1e-6, counts
exactly, the twin share to its stored 4 decimals). The classifier-alone continuity also equals the saved value. In addition, for every trip: the repaired route equals the red route of the saved
Folium map arc for arc, the raw `.route` file equals the map's green reference route arc for arc, and the GPS points shown in the map equal the raw track points. The pooled
check gives 2,393 wrong of 19,160 points, summed gaps 1,639 repaired / 64 unrepairable, and the mean over the ten trips is 88.8586% (HMM), 86.3226% (classifier alone), 51.8174% (nearest road),
continuity 90.4388% before and 99.0058% after repair. `scripts/build_story_data.py` raises `Discrepancy` and writes nothing if any of these differs.

**Reverse twins.** The project's rule (`model_evaluation/analyze_direction_errors.py`: the chosen arc's endpoints are the reversed endpoints of a route arc) is now computed from the raw network for the
nearest-road, classifier, HMM and repair stages. The earlier signature rule (saved features only: same `arc_length` and `perp_dist`, swapped start and end distances) agrees with it on every one
of the 19,160 classifier and nearest-road picks, and it is what the CI verification uses to recompute those two stages without raw data.

## What CI checks without the raw data

The raw files are not in the repository and CI has none. The committed story files are the source of truth there. `python scripts/build_story_data.py --check` (no variable set) and
`tests/test_story_data.py`, `tests/test_story_builder.py` verify them: the nearest-road and classifier stages and the whole inspector (except the HMM-specific fields) are **recomputed** from
`results/test_features.csv` with the committed model and compared field by field; the HMM and repair stages are compared with the saved CSVs; the repaired route's continuity is recomputed from the published arcs;
routes, node indices, alignment and the inspector's HMM pick are checked for consistency; the mean HMM accuracy over the ten trips must be 88.8586; the sha256 of every story file is recorded in `MANIFEST.json` and tested. The maintainer re-run on the
real files is `PATHSNAP_STUDENT_DIR=<course folder student_test> python scripts/build_story_data.py [--check]`; the folder is validated (an existing directory with the expected trip files, no symbolic link leaving it) and **no path is taken from the command line**.
The maintainer build is also exercised in CI on a synthetic trip (never reported as a result).

## Round 1 (kept for the record): without raw files

With only the repository, the classifier stage could be re-run for all ten trips (exact: 86.3226% mean) and the HMM stage for two trips (`00000007`, `00000052`), whose saved map holds the
complete road network, by recovering arc ids from the map. For the other eight the map holds a random sample (cap 4000 arcs), the re-run landed close but not exactly
(e.g. `00000065` 0.8581 vs saved 0.8607, `00000091` 0.8432 vs 0.8421), and nothing HMM-derived was published. Round 2 replaced that approach: for the two trips the raw-file build
gives the same per-fix flags, stage routes, HMM picks and candidate geometry that round 1 recovered from the maps (compared field by field), and the other eight now reproduce too.

## What stays unavailable

* Transition scores: only emission scores are stored (the transition needs the graph distance between every pair of candidates at consecutive fixes).
* Any trip other than the ten student-test trips: no features exist for the training trip, and the evaluator trips have no geometry.
* Raw GPS beyond the shown subsample (the scoreboards count **all** observations; per-fix arrays cover the shown fixes).
* A place name for any trip: nothing in the data names one. The trips span many countries (centres from 43 N to 62 N and from 93 W to 77 E), so any label would need an external check.
* A byte-for-byte regeneration of `results/test_features.csv` from the raw files on a different SciPy (see step 1).

## What was built from it

| Output | Content |
|---|---|
| `web/api/data/story/<id>.json` (10 files, 42 to 140 KB each, 897 KB in all; 37 KB gzipped for the largest, 102 KB gzipped together with its trip file) | stages `nearest`, `classifier`, `hmm`, `repair` for **all ten trips**; per-fix right/wrong/twin codes; a running correct count over all observations for a live scoreboard; stage routes and the arc chosen at every fix; the decision inspector with candidate geometry; run and repair counts; sha256 of the raw inputs |
| `index.json` | `centre`, `truth_km` for every trip; a `story` block (level `full`) for the ten student-test trips |
| `summary.json` | a `story` block with stage means and the build's verification log |
| `GET /api/trips/{id}/story` | serves the story file (same ETag, caching and 422/404 rules as the trip endpoint) |

Stage numbers (mean of the ten trips): nearest road 51.8%, classifier alone 86.3%, + HMM 88.9% (88.8586), + repair 88.9% (accuracy is unchanged by repair; continuity 90.4% to 99.0%). The nearest-road baseline is the project's `candidate_rank` 0, the arc whose midpoint is closest; the two directions of a street share the midpoint, so it is close to a coin flip between them. That is a derived figure, computed from the saved table, not a number the project reported.

Build and checks: `PATHSNAP_STUDENT_DIR=... python scripts/build_story_data.py` (about 40 s, writes `story/`), then `python scripts/build_replay_data.py` (index, summary, manifest); `--check` on both fails when files are stale or inconsistent (`make story-data`). Tests: `tests/test_story_data.py`, `tests/test_story_builder.py`, `tests/test_web_api.py`.
