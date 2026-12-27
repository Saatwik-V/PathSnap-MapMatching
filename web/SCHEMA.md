# Replay data schema (version 1)

All files live in `web/api/data/` and are produced by `scripts/build_replay_data.py` from files already committed in
this repository. They are **replay** data: precomputed output of the real PathSnap pipeline. Nothing is computed live.
Rebuild with `python scripts/build_replay_data.py`; `--check` fails if the files on disk are stale.

Conventions
* Coordinates are WGS84 decimal degrees, rounded to 6 decimals. Always `lat` first, then `lon`.
* **Accuracies are fractions in 0..1** (field names ending `_accuracy`, `_share`). **Continuities are percentages 0..100** (field names ending `_pct`).
* Geometry is column-oriented. Each trip has one node table; every arc is a pair of node indices. Arc `k` of a list `arcs`
  runs from node `arcs[2k]` to node `arcs[2k+1]`, and its coordinates are `(nodes.lat[i], nodes.lon[i])`.
* Direction matters: arc (u, v) and arc (v, u) are different roads (the two sides of a street).
* Fields marked *optional* may be absent. Nothing else is ever absent.

## Files

| File | Size | Content |
|---|---|---|
| `index.json` | about 5 KB | list of trips that have a geometry file |
| `summary.json` | about 17 KB | aggregate figures, per-trip table (also the 10 evaluator trips, metrics only), verification log |
| `models.json` | about 9 KB | the five-model comparison, the tuning pair and the 4 x 5 HMM sigma and beta grid, copied from saved result CSVs |
| `trips/<id>.json` | 40 to 220 KB each | one trip |
| `MANIFEST.json` | tiny | SHA-256 of every input file the build read |
| `ATTRIBUTION.md` | | data source statement (currently marked TO CONFIRM) |

## `index.json`

```json
{"schema_version":1,"n_trips":11,"partitions":{"student_test":"...","training":"...","evaluator":"..."},
 "trips":[{"id":"00000052","partition":"student_test","counts_towards_accuracy_claims":true,"has_prediction":true,
           "file":"trips/00000052.json","bytes":39480,"bbox":[56.79,35.85,56.83,35.90],"n_points":262,"n_gps_shown":262,
           "truth_arcs":95,"pred_arcs":100,"hmm_accuracy":0.9733,"classifier_only_accuracy":0.9313,"hmm_continuity_pct_after_repair":96.97}]}
```
Trips are ordered student_test first, then training, each by id. `hmm_accuracy`, `classifier_only_accuracy`,
`hmm_continuity_pct_after_repair`, `pred_arcs` are present only when `has_prediction` is true. `n_points` is `null` for the
one training trip whose length cannot be recovered exactly (see `gps.n_total_range`).

## `trips/<id>.json`

```json
{
 "schema_version": 1,
 "id": "00000052",
 "partition": "student_test",
 "counts_towards_accuracy_claims": true,
 "has_prediction": true,
 "source": "results/maps/trip_00000052_map.html",
 "bbox": [minLat, minLon, maxLat, maxLon],
 "nodes":   {"lat": [56.8254, ...], "lon": [35.8564, ...]},
 "network": {"arcs": [u0, v0, u1, v1, ...], "n_arcs": 1407, "sampled": false, "source_n_arcs": 1407},
 "truth":   {"arcs": [u0, v0, ...], "n_arcs": 95},
 "pred":    {"arcs": [u0, v0, ...], "n_arcs": 100, "arc_class": [0, 2, 2, 0, ...]},
 "gps": {"n_total": 262, "n_shown": 262, "step": 1, "idx": [0, 1, ...], "lat": [...], "lon": [...],
         "t": [1.0, 2.0, ...], "speed_mps": [0.0, ...],
         "true_road_in_top10": [1, 1, 0, ...], "nearest_candidate_on_route": [1, 1, 0, ...]},
 "metrics": {"n_points": 262, "hmm_accuracy": 0.9733, "...": "see below"}
}
```

| Field | Meaning |
|---|---|
| `partition` | `student_test` (held out from training, but used to choose HMM sigma and beta: development result), `training` (used to train; no PathSnap route, no metrics), or `evaluator` (never has a trip file) |
| `counts_towards_accuracy_claims` | `true` only for `student_test`. Anything with `false` must not feed an accuracy number or be presented as PathSnap output |
| `has_prediction` | `false` for the training trip: it has `truth`, `network` and `gps` only, and no `pred` key |
| `bbox` | `[minLat, minLon, maxLat, maxLon]` over everything drawn |
| `nodes` | node table, deduplicated by coordinate. Index into it with the values in every `arcs` list |
| `network.arcs` | grey road-network arcs, clipped to the trip box plus 0.0015 degrees (about 165 m). `n_arcs` = `len(arcs)/2` |
| `network.sampled` | `true` when the source map hit its 4000-arc cap, i.e. the grey network is a **random sample** (seed 42) of the local network, with visible holes. `false` when it is the complete local network. Do not present a sampled network as the full road map |
| `network.source_n_arcs` | arcs in the source map before clipping and deduplication |
| `truth.arcs` | the reference route (ground truth), arcs in driving order, directed |
| `pred.arcs` | the PathSnap route: HMM and Viterbi output plus the shortest-path arcs inserted by connectivity repair, in order. **Route-level, not per-point**: it has no timing and its length is not `n_points` |
| `pred.arc_class` | one value per `pred` arc, derived from geometry: `0` the same directed arc is on the reference route, `1` the opposite-direction twin of a reference arc is used (the main error source), `2` neither. Repair bridge arcs are included, so class 2 is not purely a wrong guess |
| `gps` | a **subsample** of the raw GPS points: every `step`-th observation (`step = max(1, n_points // 500)`), so `n_shown = ceil(n_total / step)`. The other points are not available |
| `gps.idx` | observation index (0-based) of each shown point in the original trip |
| `gps.t` | seconds, the `.track` timestamp (starts at 1.0 in these trips) |
| `gps.speed_mps` | speed from consecutive-point displacement, as the original map computed it, 2 decimals |
| `gps.n_total` | number of GPS observations in the trip. *Optional*: absent for the training trip, which has `gps.n_total_range = [lo, hi]` instead |
| `gps.true_road_in_top10` | *optional* (student_test only). 1 if at least one of the 10 candidate arcs for this point is on the reference route, else 0. This is the **ceiling** of candidate generation, not PathSnap's result |
| `gps.nearest_candidate_on_route` | *optional* (student_test only). 1 if the single nearest candidate arc (by arc midpoint) is on the reference route. A naive baseline, **not** PathSnap's result |
| `metrics` | empty object for the training trip; otherwise the table below |

There is **no per-point correct/incorrect flag for PathSnap's output**: the Folium maps do not store the per-observation
prediction and do not colour points right or wrong. Do not colour GPS points as PathSnap hits or misses. Use `pred.arc_class` for arc-level correctness.

### `metrics` (student_test trips only; keys of the training trip: none)

| Key | Unit | Meaning |
|---|---|---|
| `n_points` | count | GPS observations in the trip |
| `hmm_accuracy` | fraction | strict pointwise accuracy of the HMM output: the predicted road is anywhere on the reference route (lenient: ignores timing). Same value as `strict_top1` in `direction_error_analysis.csv`. Connectivity repair does not change it |
| `direction_agnostic_accuracy` | fraction | same, but the opposite-direction twin of a route arc also counts |
| `classifier_only_accuracy` | fraction | accuracy when each point just takes the classifier's best candidate |
| `classifier_only_continuity_pct` | percent | share of consecutive arcs that connect, classifier alone |
| `hmm_continuity_pct_before_repair` | percent | same for the HMM output before repair |
| `hmm_continuity_pct_after_repair` | percent | same after repair. Equals the continuity recomputed from `pred.arcs` |
| `gaps_repaired` / `gaps_unrepairable` | count | joins bridged / left broken (beyond the 400 m search radius) |
| `wrong_points` | count | points whose predicted road is not on the reference route |
| `wrong_reverse_twin_share` | fraction | share of the wrong points that sit on the opposite-direction twin of a route arc |
| `wrong_reverse_twin_points_approx` | count | `round(share * wrong_points)`; approximate because the share is stored to 4 decimals |
| `no_true_candidate_share` | fraction | share of points with no route arc among the 10 candidates |
| `longest_wrong_run` | count | longest run of consecutive wrong points |

Not available in `trips/<id>.json` (some of it is in the story files, see below): latency for student-test trips (only the 10 evaluator trips have it, in `summary.json`), per-stage routes
for the classifier-only variant, raw GPS beyond the shown subsample.

## `summary.json`

Top-level keys: `schema_version`, `student_test`, `evaluator_dry_run`, `readme_claims_checked`, `trips`, `verification`.

* `student_test.mean_of_trips_pct`: means of the ten per-trip values, in percent (the README convention):
  `classifier_only_accuracy` 86.3226, `hmm_accuracy` 88.8586, `hmm_plus_repair_accuracy` (same as `hmm_accuracy`),
  `direction_agnostic_accuracy`, `classifier_only_continuity` 76.8196, `hmm_continuity_before_repair` 90.4388, `hmm_continuity_after_repair` 99.0058.
* `student_test.pooled_over_points`: 2393 wrong of 19160 points (pooled accuracy 87.51%, a different average from the mean of trips).
* `student_test.direction_errors`: `pooled_share_of_wrong_points_on_twin` 0.4012 (the "about 40%"), `mean_of_per_trip_shares` 0.2939, `trips_where_hmm_beat_classifier` 10.
* `student_test.repair`: 1639 gaps repaired, 64 unrepairable.
* `evaluator_dry_run`: accuracy mean/min/max, mean latency in ms, and a **legacy** continuity (older looser rule, not comparable with 99.0%). These trips have no geometry.
* `trips[]`: 20 rows (10 student_test, 10 evaluator). Common keys: `id`, `partition` (`student_test` or `evaluator`), `has_geometry`,
  `n_points`, `hmm_accuracy`, `direction_agnostic_accuracy`, `wrong_points`, `wrong_reverse_twin_share`. Student-test rows add the metrics above;
  evaluator rows add `latency_ms` and `legacy_undirected_continuity_pct`.
* `verification[]`: `{check, ok}` records of everything the build cross-checked. All `ok` are `true`, or the build refuses to write.

Example, `summary.json`:
```json
{"student_test":{"mean_of_trips_pct":{"hmm_accuracy":88.8586,"hmm_continuity_after_repair":99.0058},
 "direction_errors":{"pooled_share_of_wrong_points_on_twin":0.4012}}}
```

## `models.json`

Served at `GET /api/models`. Every figure is copied from `results/five_model_comparison.csv`, `results/tuned_vs_untuned.csv` and `results/hmm_param_sweep.csv`; nothing was re-run. The build checks it against the docs (see the `five models:` and `HMM sweep` entries of `summary.json` `verification`).
Same unit rule as above: fields ending `_accuracy` are fractions in 0..1, fields ending `_pct` are percentages. F1 and log loss are plain numbers.

```json
{"schema_version":1,"note":"...","scopes":{"cv":"...","student_test":"...","route_continuity":"..."},
 "models":[{"name":"Histogram Gradient Boosting","family":"Boosting","config":"...","cv_macro_f1":0.7908,"cv_top1_accuracy":0.7309,"cv_log_loss":0.4117,
            "train_time_s":5.68,"inference_latency_ms":0.001,"student_test_top1_accuracy":0.8488,"student_test_macro_f1":0.791,"student_test_log_loss":0.4673,
            "route_continuity_pct":99.02}],
 "derived":{"best_cv_macro_f1_model":"...","histgb_gap_to_best_cv_macro_f1":0.0044,"mlp_to_histgb_train_time_ratio":18.98,"student_test_top1_accuracy_range":[0.8068,0.8488],"student_test_macro_f1_spread":0.0367},
 "tuning":{"model":"...","optuna_trials":30,"untuned":{"cv_macro_f1":0.7908,"student_test_top1_accuracy":0.8488,"student_test_macro_f1":0.791,"student_test_log_loss":0.4673},"tuned":{}},
 "hmm_settings":{"sigma_m":[5,10,15,25],"beta_m":[25,50,100,200,400],"chosen":{"sigma_m":25,"beta_m":50},
                 "cells":[{"sigma_m":25,"beta_m":50,"accuracy":0.888586,"continuity_pct_before_repair":90.4388,"continuity_pct_after_repair":99.0058,"gaps_repaired":1639,"gaps_unrepairable":64}],"note":"..."}}
```

Which number is which (this is easy to get wrong):

* `cv_*`: trip-grouped cross-validation on the 80 training trips. This is where the five families were compared.
* `student_test_*`: the same fitted models scored on the 10 student-test trips. Held out from training, but the HMM settings were chosen on them, so a development result. `student_test_top1_accuracy` is the share of GPS points whose highest-probability candidate is on the route. It is **not** the 86.3% "classifier alone" figure of `summary.json`, which comes from the tuned model in `hmm_vs_classifier_studenttest.csv`.
* `route_continuity_pct`: mean continuity of the HMM, Viterbi and repair route when that model supplies the probabilities. Repair joins gaps by construction, so all five land at 99.0 to 99.2 and the column hardly separates them.
* `hmm_settings.cells`: means over the 10 student-test trips. The cell (25, 50) is the headline row (88.86%, 99.01%, 1,639 and 64 gaps).

## Story data (additive, optional): stages, per-fix scoreboard and decision inspector

New in this revision. Everything here is **optional and additive**: `schema_version` stays 1, no existing field changes, and a client that
ignores it keeps working. Produced by `scripts/build_story_data.py` (see `docs/11-story-data-feasibility.md` for how the data was obtained
and what was verified). The data is a **replay of a re-run of the saved pipeline**, not live matching.

Where it appears
* `index.json` trip entries gain optional `centre` and `truth_km` (all 11 trips) and `story` (the ten student-test trips only; all have `level: "full"`).
* `GET /api/trips/{id}/story` returns `web/api/data/story/<id>.json` (404 for trips without one; same ETag, caching and 422 rules as `/api/trips/{id}`).
* `summary.json` gains an optional top-level `story` block (stage means over the ten trips).

### Two levels (all ten student-test trips are now `"full"`)

| `level` | Trips | What the story file holds |
|---|---|---|
| `"full"` | **all ten** student-test trips (`00000000`, `00000007`, `00000009`, `00000040`, `00000052`, `00000056`, `00000065`, `00000076`, `00000077`, `00000091`) | all four stages with a route and per-fix flags, plus the inspector **with candidate road geometry** |
| `"points"` | none at the moment (kept in the schema) | stages `nearest` and `classifier` with per-fix flags and scoreboard, plus the inspector **without road geometry**. No `hmm` and no `repair` stage, no stage routes |

Why: the HMM stage needs the whole road graph, and the first release only had it for two trips (rebuilt from the saved maps). The owner's raw course
files for all ten trips were then used to re-run the project's own pipeline, unchanged, and a trip is `"full"` only if that re-run equals every
saved number (accuracy, continuity before and after repair, gaps, wrong points, reverse-twin share, wrong runs) and the saved route arc for arc.
All ten do. A trip that did not reproduce would stay `"points"`; a UI must still branch on `level` and on which `stages` keys exist.

Additive changes since the first release (nothing was renamed or removed; `schema_version` stays 1)
* every stage gains `n_wrong_runs` and `longest_wrong_run` (runs of consecutive wrong observations over ALL observations);
* the `repair` stage gains `n_gaps_repaired` and `n_gaps_unrepairable` (the connectivity-repair counts);
* `source` (level `"full"`): `{ raw_files_sha256: {track, nodes, arcs, route}, n_nodes, n_arcs, candidates }`, the sha256 of the four raw course files the
  re-run used (the files themselves are not published) and the size of the trip's road network. Informational; do not render it.

### `index.json` additions

```ts
interface IndexEntryStoryExtras {
  centre?: [number, number];          // [lat, lon] centre of the trip's bbox, 4 decimals
  truth_km?: number;                  // length of the reference route, km, 2 decimals (haversine along its arcs)
  story?: { level: "full" | "points"; file: string; bytes: number; nearest_road_accuracy: number; classifier_accuracy: number };
}
```
No place name is given: nothing in the data names a place, so none is guessed. Show `centre` and `truth_km`.

### `story/<id>.json`

```ts
type Stage = "nearest" | "classifier" | "hmm" | "repair";

interface StoryDoc {
  schema_version: 1;
  id: string;                          // same as the trip id
  level: "full" | "points";
  n_total: number;                     // GPS observations in the trip (== trip.gps.n_total == metrics.n_points)
  n_shown: number;                     // == trip.gps.n_shown; every per-fix array below has exactly this length
  step: number;                        // == trip.gps.step; per-fix arrays are aligned with trip.gps.idx
  stage_order: Stage[];                // the stages present, in pipeline order
  codes: { ok: 0; wrong: 1; wrong_reverse_twin: 2 };
  scoring: string;                     // the definition of right/wrong, in words
  source?: { raw_files_sha256: { track: string; nodes: string; arcs: string; route: string }; n_nodes: number; n_arcs: number; candidates: string };  // level "full" only, informational
  nodes?: { lat: number[]; lon: number[] };   // level "full" only: node table for every arc list in THIS file (not the trip file's table)
  stages: Partial<Record<Stage, StageData>>;
  inspector: Inspector;
  verification: { check: string; ok: boolean }[];   // every check the build made; all ok === true or the file is not written
}

interface StageData {
  label: string;                       // "Nearest road", "Classifier alone", "+ HMM and Viterbi", "+ Connectivity repair"
  n_correct: number;                   // over ALL n_total observations (not just the shown ones)
  accuracy: number;                    // fraction 0..1, == n_correct / n_total
  n_wrong: number;                     // == n_total - n_correct
  n_wrong_reverse_twin: number;        // of the wrong ones, how many sit on the opposite-direction twin of a route arc
  n_wrong_runs: number;                // runs of consecutive wrong observations, over ALL observations (the project's definition)
  longest_wrong_run: number;           // length of the longest such run
  n_gaps_repaired?: number;            // stage "repair" only: gaps the connectivity repair bridged (== hmm_vs_classifier_studenttest.csv)
  n_gaps_unrepairable?: number;        // stage "repair" only: gaps beyond the 400 m search radius, left as they are
  continuity_pct?: number;             // percent; level "full" only. For nearest, classifier and hmm it is the project's per-observation figure (a repeated arc counts as a connected step), so it is NOT recomputable from the de-duplicated `route`; for repair it equals the saved route continuity and is recomputable
  code: (0 | 1 | 2)[];                 // per shown fix: 0 ok, 1 wrong, 2 wrong but on the reverse twin of a route arc
  running_correct: number[];           // per shown fix i: correct observations among observations 0..gps.idx[i] inclusive, counted over ALL observations
  route?: { arcs: number[]; n_arcs: number };  // level "full" only: flat [u0, v0, u1, v1, ...], node indices into story.nodes, driving order; consecutive repeats of the same arc are collapsed
  at?: number[];                       // level "full" only: per shown fix, index (0-based) of the arc in route that the stage chose for that fix
}

interface Inspector {
  k: number;                           // candidates per fix (10)
  sigma_m: number;                     // HMM emission sigma used by the pipeline (25)
  beta_m: number;                      // HMM transition beta (50). Transition scores are NOT included
  emission_formula: string;
  fixes: number[];                     // observation indices (subset of trip.gps.idx), about every 10th shown fix, at least 40 per trip
  cands: InspectorFix[];               // same length as fixes
}

interface InspectorFix {             // all arrays have length <= k and are ordered nearest-first (index == candidate_rank)
  prob: number[];                      // classifier probability that this candidate is on the route, 4 decimals
  emission: number[];                  // prob * exp(-dist^2 / (2 sigma^2)), floored at 1e-6, 6 significant digits; NOT normalised
  dist_m: number[];                    // perpendicular distance from the fix to the candidate, metres
  on_route: (0 | 1)[];                 // candidate arc is on the reference route (the project's label)
  reverse_of_route: (0 | 1)[];         // candidate is not on the route but its opposite-direction twin is
  pick_classifier: number;             // index into the arrays above: the candidate with the highest prob
  pick_hmm?: number;                   // level "full" only: index of the arc the HMM/Viterbi decode chose for this fix
  u?: number[]; v?: number[];          // level "full" only: node indices (into story.nodes) of each candidate arc, driving direction u -> v
}
```

Rules for the UI
* `code`, `running_correct` and `at` are aligned with `trip.gps.idx` (not with the inspector's `fixes`). Running accuracy at shown fix `i` is
  `running_correct[i] / (trip.gps.idx[i] + 1)`; the last value divided by the last observation count equals `accuracy` (up to the unshown tail).
* Stage routes are separate from `trip.pred`. For `repair`, the route equals `trip.pred.arcs` arc for arc (checked by the build), but is expressed in `story.nodes`.
* `hmm` is the decode **before** connectivity repair (it can contain jumps between arcs that do not join); `repair` splices bridge arcs into those jumps. Per-fix flags are identical for the two (repair never changes the per-fix assignment).
* `nearest` is the project's candidate rank 0: the arc whose **midpoint** is closest. The two sides of a street have the same midpoint, so this baseline is a coin flip between the two directions.
* "Right" is the project's own definition (`label_y`): the chosen arc is **anywhere** on the reference route. It ignores timing. See `scoring`.
* Nothing here is computed in the browser or on the server: it is all precomputed. Do not call it live matching.

## Honest limits to carry into the UI

1. Accuracy is lenient (road anywhere on the true route); it is a proxy.
2. Ten student-test trips, tuned on: a development result. The training trip is not evidence of anything.
3. The PathSnap route is a connected route; connectedness is not correctness (the twin-road error stays connected).
4. The grey network may be a sample, and only every `step`-th GPS point is available.
