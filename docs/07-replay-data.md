# 07 - Replay data for the public demo

A public demo cannot run the pipeline: the raw course dataset (tracks, full road networks) is not in this repository and
may not be redistributed. So the live demo **replays** results the real pipeline already produced. This note says what
was extracted, how it was checked, and what the replay cannot show. The exact file format is in [`web/SCHEMA.md`](../web/SCHEMA.md).

Build: `python scripts/build_replay_data.py` (standard library only, deterministic, `--check` reports staleness; run `scripts/build_story_data.py` first when story files are to be refreshed).
Output: `web/api/data/` (about 1.6 MB: 11 trip files of 39 to 220 KB, `index.json`, `summary.json`, `models.json`, `MANIFEST.json`, `ATTRIBUTION.md`).
Tests: `tests/test_replay_data.py` (59 tests, no network).

## What was extracted

| Source file | Used for |
|---|---|
| `results/maps/trip_<id>_map.html` (10 student-test trips) | road network, reference route, PathSnap route, GPS sample, with times and speeds |
| `results/maps/eda_train_trip_00000061_map.html` (1 training trip) | network, reference route, GPS sample. No PathSnap route: the model was never run for display on it |
| `results/hmm_vs_classifier_studenttest.csv` | accuracy, continuity before and after repair, gaps repaired and unrepairable |
| `results/direction_error_analysis.csv` | direction-agnostic accuracy, wrong points, reverse-twin share, candidate ceiling, longest wrong run (student-test and evaluator) |
| `results/evaluator_predemo_run.json` | evaluator latency and legacy continuity (metrics only) |
| `results/test_features.csv` | observation times and, per point, whether a true-route arc is among the 10 candidates |
| `results/five_model_comparison.csv`, `results/tuned_vs_untuned.csv`, `results/hmm_param_sweep.csv` | `models.json`: the five-model comparison (cross-validation versus student-test columns kept apart), the tuning pair and the 4 x 5 HMM sigma and beta grid. Checked against the documented claims (MLP best by CV F1, HistGB within 0.0044, MLP about 19x slower, grid cell (25, 50) equals the headline row) |

How the Folium maps are read (from `visualisations/folium_map.py`, which wrote them): grey `#999999` is the road network, green `#2ca02c` the
reference route, red dashed `#d62728` the PathSnap route, blue circles the GPS points. `generate_production_artifacts.py` passes
`repaired_route_arc_ids`, so the red line is the HMM and Viterbi output **with connectivity-repair bridge arcs**, not the per-point decode.

## How it was verified

Every check below is run by the build (it refuses to write on a mismatch) and again, independently, by the tests.

* **The red line is the repaired route.** Continuity recomputed from the red polyline (consecutive arcs where one ends where the next starts) equals `hmm_continuity_pct` in the CSV
  **exactly for all 10 trips**, and the number of broken joins equals `n_gaps_unrepairable`. A different layer would not do that.
* **GPS sample.** The map holds every `n // 500`-th observation. For all 10 trips the stride and count match that rule against `n_timesteps`, and all shown timestamps equal `results/test_features.csv`.
* **Candidate ceiling.** The share of points with no true-route arc among the 10 candidates, recomputed from `test_features.csv`, equals `no_true_candidate_share` for all 10 trips.
* **Two CSVs agree.** `strict_top1` = `hmm_pointwise_acc` (4-decimal rounding), `wrong_points` = `(1 - accuracy) * n`.
* **README headline numbers reproduce:** classifier alone 86.32% accuracy and 76.82% continuity; HMM 88.86% and 90.44%; with repair 88.86% (repair never changes per-point assignments) and 99.01%;
  2,393 of 19,160 points wrong, of which about 960 (40.1% pooled, 29.4% mean of per-trip shares) are on the opposite-direction twin; 1,639 gaps repaired, 64 unrepairable; HMM better on 10 of 10 trips.
  Evaluator dry run: 86.32% mean accuracy, 62.36% to 95.19%, 941 ms mean latency. No discrepancy was found.
* **Cross-check with the existing offline viewer.** For trip 00000007 the reference route, predicted route and GPS sample equal the data embedded in `docs/demo/pathsnap_demo_trip_00000007.html`.

One finding that contradicts a documentation sentence: `results/data_quality_notes.md` says reference routes are 100% continuous. In the saved maps this holds for 9 of 10 student-test trips; trip 00000076 has one jump of about 15 m
in its reference route (after the 13th arc). It is kept as is and pinned in a test.

## What is NOT in the replay, and why

* **No per-point correct/incorrect flag for PathSnap.** The maps draw every GPS point in the same blue and store no per-observation prediction (`predicted_arc_ids` was not saved). The data holds only arc-level correctness of the route (`pred.arc_class`, from geometry)
  and two per-point facts that are *not* PathSnap's output: whether a true road is among the 10 candidates, and whether the nearest candidate is on the route.
* **Only a subsample of GPS points** (every 2nd to 7th for the long trips; all points for trips under 1,000 points). The rest was never exported.
* **The road network is partly a random sample.** The map generator capped it at 4,000 arcs and sampled when more existed: that is the case for 8 of the 10 student-test trips and the training trip. Only trips 00000007 and 00000052 have the complete local network.
* **No classifier-only route.** The maps contain one PathSnap route; classifier-only accuracy and continuity exist only as numbers.
* **No timing on routes.** Routes are arc sequences; there is no time-to-arc alignment, so a replay animation can step along GPS points or along the route, but must not claim the two are synchronised.
* **No latency for student-test trips.** Only the evaluator dry run recorded it (941 ms mean, 266 to 2,372 ms).
* **No geometry for the 10 evaluator trips**, so they appear only as metrics. Their continuity figure uses the older, looser rule and is labelled legacy.
* **Training trip 00000061** has no PathSnap route, no metrics and an unknown exact length (1,429 or 1,430 points). It is flagged `counts_towards_accuracy_claims: false`.
* **Not re-run:** nothing was recomputed through the model; the replay shows what was saved, so it cannot show new trips.

## Story data (added later): what changed in the list above

Since this note was written, a re-run of the saved pipeline produced part of what was listed as missing (see [11-story-data-feasibility.md](11-story-data-feasibility.md)):

* **Per-point right/wrong flag:** now available for all four stages (nearest road, classifier, HMM, repair) for all ten student-test trips. The HMM and repair stages come from a re-run of the project's own pipeline on the raw course files, which reproduced every saved number exactly. It is in `web/api/data/story/<id>.json`, not in the trip files (those are unchanged).
* **Stage routes** (nearest road, classifier, HMM, repair) are available for all ten trips, with the arc chosen at every shown fix.
* **Counts cover all observations**, not just the shown subsample: the scoreboards are computed over every observation from `results/test_features.csv` and the re-run.
* Still missing: transition scores, latency for student-test trips, evaluator geometry.

Build: `PATHSNAP_STUDENT_DIR=<course folder student_test> python scripts/build_story_data.py` (maintainer step, needs the raw course files), then `python scripts/build_replay_data.py` (`make story-data`); `--check` on both (without the variable, `build_story_data.py --check` verifies the committed files, which is what CI does). Format: [`web/SCHEMA.md`](../web/SCHEMA.md). Tests: `tests/test_story_data.py`.

## Honest limits that carry over

Accuracy is lenient (road anywhere on the true route); the 10 student-test trips influenced the HMM settings, so 88.9% is a development result; the evaluator trips were looked at in a dry run; 99.0% continuity shows only that the route is connected.
See [06-methodology-audit.md](06-methodology-audit.md).

## Data source

The repository itself never named the public origin of the course dataset (see [00-gap-analysis.md](00-gap-analysis.md), G4). The author says the whole class received the same material with no licence file or restrictions, and the four-file trip layout (`.track`, `.nodes`, `.arcs`, `.route`) matches the public Kubicka et al. map-matching dataset (Zenodo, DOI 10.5281/zenodo.57731, CC BY-SA 4.0). That is an inference, not something the course staff confirmed. `web/api/data/ATTRIBUTION.md` records the basis, what was changed, and that the replay files are shared under CC BY-SA 4.0.
