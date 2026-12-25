# 06 - Leakage and methodology audit (honest version)

Scope: the evidence in this repository (code, saved results, the report). The raw course dataset is **not** in the repository and was not available to me,
so nothing below was re-run on raw data. Each item says whether I verified it, how, and how much it matters.

## What is solid (verified)

| Claim | How I checked it | Result |
|---|---|---|
| Cross-validation is grouped by trip | read `train_5_models.py`, `tune_optuna.py`, `calibrate_model.py`; they now call `model_training/splits.py`, which **raises** if a trip is in both folds (`tests/test_splits.py`, including a test that breaks the splitter and sees the guard fire). The refactor produces the exact same folds as plain `GroupKFold` (tested). | OK |
| Random seeds are fixed | `grep` for `random_state` / `seed`: every sklearn model uses 42, `TPESampler(seed=42)`, sampling in the map uses 42. Now one constant `SEED` in `pathsnap_config.py`. `tests/test_pipeline_e2e.py` trains twice and gets identical predictions; `tests/test_training_scripts.py` runs Optuna twice and gets the same winner. | OK |
| Feature extraction uses only the trip's own points | `candidate_gen.py` / `extract_features.py` work per trip; the only "global" things are the constant 111139 m/degree and K. There is no cross-trip normalisation. The scaler for LR/kNN/MLP is fit on the training fold only. | OK |
| The classifier numbers in the README reproduce | `make reproduce-small` re-scores the committed tuned model on the committed 10-trip feature file: Top-1 84.99%, macro F1 0.7937, log loss 0.4719, identical to `results/tuned_vs_untuned.csv` | OK |
| README headline table matches saved files | `make verify-numbers` -> [results/headline-numbers.md](results/headline-numbers.md): 11/11 checks | OK |
| The decoder is correct on cases with a known answer | Viterbi equals brute-force enumeration on 8 random small problems; hand-computed probability 0.9 x e^-0.4 x 0.9 | OK |

## What is weak (verified, and what it means for the claims)

1. **The label and the accuracy metric are "arc is somewhere on the true route", not "right arc at the right time".**
   `label_y = 1` if the candidate arc id is in the `.route` set; `pointwise_accuracy` uses the same test. Consequences:
   * A road driven later (or earlier, or in a loop) is "correct" for a GPS point nowhere near it.
   * The metric cannot see timing errors, only membership errors. The 88.9% is therefore an *optimistic* proxy of true per-point accuracy.
   * `results/data_quality_notes.md` (Vikas Jadar's notes) says ground truth is aligned with "a normalized temporal window along the route". The code does not do that.
   `tests/test_candidates.py::test_label_is_set_membership_not_time_aligned` and `tests/test_metrics.py::test_accuracy_is_set_membership_so_a_wrong_time_still_counts` pin this behaviour down.
   *Not fixed*: it would invalidate every trained model and published number, and retraining needs the raw data.
2. **Direction is the dominant error and the metric hides part of it.** On the 10 student-test trips, 2,393 of 19,160 points (12.5%) are wrong; pooled over trips,
   **about 40%** of those wrong points sit on the opposite-direction twin of a route arc (mean of per-trip shares: 29%; trip 00000007: 73%). Ignoring direction, accuracy rises (e.g. trip 00000007: 93.9% -> 98.4%).
   Source: `results/direction_error_analysis.csv`. Continuity cannot flag this, which is why the README says "connected, not correct".
3. **Only 10 student-test trips and they influenced a setting.** The HMM (sigma, beta) = (25 m, 50 m) was picked on those 10 trips (20-point grid, `results/hmm_param_sweep.csv`), so 88.9% / 99.0% is a **development** number, as the README says.
   Mitigation visible in the data: the 20 grid cells land between 86.9% and 88.9% mean accuracy, and the top several are within 0.3 points of each other, so the exact choice matters little among reasonable values.
   Uncertainty: trip-level 95% bootstrap interval for the mean HMM accuracy is **[85.2%, 92.0%]**, per-trip range 76.3% to 97.3%.
4. **The evaluator partition is no longer pristine.** `results/direction_error_analysis.csv` and `evaluator_predemo_run.json` contain per-trip scores and error diagnostics for the 10 evaluator trips.
   The README states these were a dry run; the diagnostics (`analyze_direction_errors.py`) are labelled post-hoc and do not feed tuning, and I found no code path where they do, but a reader should treat the evaluator numbers as "looked at", not blind.
5. **The evaluator continuity number was produced with a looser definition** than the README's 99.0% for student-test (see gap G2). It cannot be re-measured without the evaluator data.
6. **Candidate recall is capped.** Candidates come from a KD-tree over arc *midpoints* with K=10. In `results/direction_error_analysis.csv` the share of points with no correct candidate among the 10 is 0.4% to 5.2% on student-test trips (mean of trips 2.2%, pooled over points 1.8%). `tests/test_candidates.py` demonstrates how a long road can be missed.
7. **Classifier early stopping is not trip-grouped.** `HistGradientBoostingClassifier(early_stopping='auto')` uses a random 10% row split as internal validation when n > 10,000, and the MLP uses `early_stopping=True` the same way. This happens *inside* each training fold, so it cannot leak into the held-out fold, but rows of one trip appear on both sides of the internal split. For the shipped tuned model `n_iter_ == max_iter == 150`, i.e. early stopping never triggered, so it had no effect there.
8. **Small tuning gain.** Tuning moved CV macro F1 0.7908 -> 0.7970 and student-test Top-1 84.88% -> 84.99% (+0.11 points) while student-test log loss got slightly worse (0.4673 -> 0.4719). The README already calls it small; I would not call it a win in an interview.
9. **Dataset geography.** 80 training trips come from many countries (Russia 17, Germany 9, North America 6, ...; `results/data_quality_notes.md`). Whether student-test trips are from the same regions as training trips is not documented. A trip-level split (which is what is done) does not guarantee region-level generalisation.

## What I could not verify

* That no trip appears in more than one partition (needs the raw files). `scripts/check_partition_overlap.py` does exactly this check (same id, or byte-identical `.track`) and is tested on the toy data; run it when you have the dataset: `python scripts/check_partition_overlap.py`.
* That the saved result CSVs were produced by exactly the committed code (no run logs/commit hashes were stored). The classifier part is re-derivable (see above); the HMM part is not, without the data.
* The 99.0% -> any downstream claim about real-world roads: everything here is on one hackathon dataset.

## Practical advice for an interview

Say: "88.9% pointwise accuracy and 99.0% continuity on 10 student-test trips; accuracy counts a prediction as right when the arc is on the true route, so it is a lenient proxy; the HMM improved accuracy on 10 of 10 trips by +2.5 points on average; the main remaining error is opposite-direction twins; (sigma, beta) were picked on the same 10 trips, so it is a development result."
