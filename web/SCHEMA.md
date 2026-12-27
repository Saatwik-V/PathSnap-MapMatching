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

Not available: latency for student-test trips (only the 10 evaluator trips have it, in `summary.json`), per-stage routes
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

## Honest limits to carry into the UI

1. Accuracy is lenient (road anywhere on the true route); it is a proxy.
2. Ten student-test trips, tuned on: a development result. The training trip is not evidence of anything.
3. The PathSnap route is a connected route; connectedness is not correctness (the twin-road error stays connected).
4. The grey network may be a sample, and only every `step`-th GPS point is available.
