# Headline numbers: README versus the saved result files

Produced by `python scripts/verify_headline_numbers.py --write docs/results/headline-numbers.md`
(inputs: `results/hmm_vs_classifier_studenttest.csv`, `results/five_model_comparison.csv`, `results/evaluator_predemo_run.json`,
`results/tuned_vs_untuned.csv`). No dataset is needed. **All checks passed.**

| What | README says | Recomputed | Tolerance | OK |
|---|---|---|---|---|
| classifier alone: pointwise accuracy (%) | 86.3% | 86.3226 | +/-0.05 around 86.3 | yes |
| classifier alone: route continuity (%) | 76.8% | 76.8196 | +/-0.05 around 76.8 | yes |
| + HMM/Viterbi: pointwise accuracy (%) | 88.9% | 88.8586 | +/-0.05 around 88.9 | yes |
| + HMM/Viterbi: route continuity (%) | 90.4% | 90.4388 | +/-0.05 around 90.4 | yes |
| + repair: route continuity (%) | 99.0% | 99.0058 | +/-0.05 around 99.0 | yes |
| evaluator dry run: mean accuracy (%) | 86.3% | 86.3190 | +/-0.05 around 86.3 | yes |
| evaluator dry run: mean continuity (%) | 99.1% | 99.1470 | +/-0.05 around 99.1 | yes |
| evaluator dry run: min accuracy (%) | 62.4% | 62.3600 | +/-0.05 around 62.4 | yes |
| evaluator dry run: max accuracy (%) | 95.2% | 95.1900 | +/-0.05 around 95.2 | yes |
| HistGB within 0.04 macro F1 of the best (CV) | <= 0.04 | 0.0044 | +/-0.04 around 0.0 | yes |
| MLP trains about 19x slower than HistGB | ~19x | 18.9842 | +/-0.5 around 19.0 | yes |

## How much to trust them (uncertainty, not in the README table)

* Only **10 student-test trips**. Mean HMM pointwise accuracy 88.86%, trip-level 95% bootstrap interval **[85.2%, 92.0%]**; per-trip range 76.3% to 97.3%.
* HMM gain over classifier-only: mean **+2.54 points**, bootstrap interval [+1.65, +3.43]; improved on **10 of 10** trips.
* The repair stage patched 1639 gaps and left 64 unrepairable (beyond the 400 m search radius) across these trips.
* The five model families span 80.68% to 84.88% student-test Top-1 and 0.0367 in test macro F1 (different metrics from the pointwise accuracy above, so do not compare the numbers directly); three of them are within 0.01 F1 of each other.
* Tuning: CV macro F1 0.7908 -> 0.7970; student-test Top-1 84.88% -> 84.99% (a +0.11 point change, well inside trip-to-trip variation).
* The evaluator numbers come from `results/evaluator_predemo_run.json`, produced through the API **before** the strict-continuity fix (see docs/00-gap-analysis.md G2): their continuity column used the looser 'shares a node' rule. The evaluator data is not in this repository, so they cannot be re-measured here.
