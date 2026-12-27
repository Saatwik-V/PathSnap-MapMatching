# 11 - Story data: can the saved pipeline be re-run offline?

Question: the owner's raw course data (`Student folder/`: `.track`, `.nodes`, `.arcs`, `.route`) is not in this repository, so can the
pipeline still be re-run to produce richer replay data (a per-point right/wrong flag, a classifier-only route, per-fix candidate scores)?
This note records what was found, what was reproduced exactly, and what was not. It is written as the investigation went.

## Verdict

**Partly.** The classifier stage can be re-run for all 10 student-test trips, and reproduces the saved numbers exactly. The HMM and repair
stages can be re-run, and reproduce the saved numbers exactly, for **2 of the 10 trips** (`00000007`, `00000052`). For the other 8 the road
graph is incomplete in everything the repository holds, the re-run lands close but not exactly on the saved numbers, and **nothing
HMM-derived is published for them**. The headline "88.9% with the HMM" therefore cannot be reproduced over all ten trips from this
repository; it is reproduced trip by trip for two.

## What exists in the repository

| Needed | Where | Present? |
|---|---|---|
| Raw trips (`.track`, `.nodes`, `.arcs`, `.route`) | `Student folder/` (git-ignored) | No. Searched all 48 commits of all branches: only the synthetic toy data is ever committed |
| Trained classifier | `results/best_tuned_model.joblib` (1.4 MB), checksum in `results/model_checksums.sha256` | Yes |
| Candidate features for all 10 student-test trips, **every observation, all 10 candidates**, 12 features, label | `results/test_features.csv` (191,600 rows) | Yes |
| Road network with arc ids | nowhere | **No**. The Folium maps hold arc coordinates but no arc ids, and a random sample (cap 4000, seed 42) for 8 of 10 trips |
| Per-observation HMM output (`predicted_arc_ids`) | nowhere | No (only the repaired route as geometry) |

## What was re-run, and how closely it matches

**1. Classifier alone, all 10 trips (exact).** Scoring `results/test_features.csv` with the committed tuned model and taking the most
probable candidate per observation reproduces `classifier_only_pointwise_acc` of `results/hmm_vs_classifier_studenttest.csv` for every trip
to 6 decimals, and the mean of the ten is **86.3226%** (README: 86.3%). Per-point flags for the classifier stage are therefore real.

**2. Recovering arc geometry from the features (two trips).** `test_features.csv` has arc ids but no coordinates. The Folium maps have
coordinates but no ids. They can be joined: for each shown GPS point, compute the same four numbers the pipeline stored (`arc_length`,
`perp_dist`, `dist_to_start`, `dist_to_end`) against every arc in the map, and match within 0.6 m (coordinates are rounded to 6 decimals,
about 0.1 m). For trip `00000052` all 2,620 candidate rows match exactly one map arc (391 distinct arc ids, 100%); for `00000007` all 6,770
rows match (466 ids, then 8 more ids seen only at unshown points are found by locating those unshown points from their candidates' distances,
for 474 of 474).

**3. HMM and repair re-run, using the project's own `decode_viterbi` unchanged on the rebuilt graph.** The great-circle step between
consecutive GPS points, which the project took from the raw track, is recovered from the stored `speed_mps * max(delta_t, 0.1)` (4 decimals).

| Trip | Network in map | accuracy | continuity after repair | before repair | gaps repaired / unrepairable |
|---|---|---|---|---|---|
| `00000052` | complete | 0.9732824 = saved | 96.9697 = saved | 88.8889 = saved | 26 / 3 = saved |
| `00000007` | complete | 0.9387001 = saved | 99.1597 = saved | 98.4479 = saved | 19 / 2 = saved |

Both equal the saved values to every printed digit.

**4. The other 8 trips (not exact, therefore not published).** The map holds a random sample of the network, so 20% to 60% of candidate arcs
have no geometry and shortest paths can run through missing arcs. Examples of the same re-run: trip `00000065` accuracy 0.8581 vs saved
0.8607 (continuity numbers exact); `00000091` 0.8432 vs 0.8421; `00000000` accuracy exact but continuity 98.63 vs 98.62 and 122 vs 120 gaps
repaired. Close, not equal, so the gate (reproduce the saved numbers) is not met and these trips get no HMM-level data.

## Gate

The rule: a re-run that does not reproduce the saved numbers must not be published. Applied per stage and per trip:
the classifier stage passes for 10 of 10 trips (86.3226% mean, exact per trip); the HMM and repair stages pass for 2 of 10 trips and are
published only for those. The build re-checks every figure against the saved CSVs and refuses to write if one differs.

## What stays unavailable

* HMM or repair per-point flags for 8 of 10 trips; classifier or nearest-road routes drawn on the map for those 8 (no arc geometry for 20% to 60% of the candidates).
* Transition scores: only emission scores are stored (the transition needs the graph distance between every pair of candidates at consecutive fixes).
* Any trip other than the 10 student-test trips: no features exist for the training trip, and the evaluator trips have no geometry.
* Raw GPS beyond the shown subsample, except that the stage scoreboards count **all** observations (the flags come from `test_features.csv`, which has every observation).
* A place name for any trip: nothing in the data names one.

Build and checks: `python scripts/build_story_data.py` and `python scripts/build_story_data.py --check`.
