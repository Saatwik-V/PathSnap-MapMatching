"""
Recomputes every headline number quoted in README.md from the saved result files and fails loudly on a mismatch.

    python scripts/verify_headline_numbers.py                      # prints a report, exit 1 on mismatch
    python scripts/verify_headline_numbers.py --write docs/results/headline-numbers.md

Inputs are only files committed in results/ (no dataset needed). Also prints uncertainty: with only ten
student-test trips a mean is a noisy estimate, so a trip-level bootstrap interval is added (seeded).
"""

from __future__ import annotations

import argparse
import json
import os
import sys

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import pathsnap_config as cfg

R = cfg.RESULTS_DIR


def _csv(name: str) -> pd.DataFrame:
    return pd.read_csv(os.path.join(R, name), dtype={"trip_id": str})


def bootstrap_ci(values: np.ndarray, n: int = 10000, seed: int = cfg.SEED) -> tuple[float, float]:
    """95% percentile bootstrap interval of the mean, resampling TRIPS (the unit that is independent)."""
    rng = np.random.default_rng(seed)
    means = rng.choice(values, size=(n, len(values)), replace=True).mean(axis=1)
    return float(np.percentile(means, 2.5)), float(np.percentile(means, 97.5))


def compute() -> dict:
    hv = _csv("hmm_vs_classifier_studenttest.csv")
    out: dict = {}
    out["n_student_trips"] = int(len(hv))
    out["clf_acc"] = hv.classifier_only_pointwise_acc.mean() * 100
    out["clf_cont"] = hv.classifier_only_continuity_pct.mean()
    out["hmm_acc"] = hv.hmm_pointwise_acc.mean() * 100
    out["hmm_cont_pre_repair"] = hv.pre_repair_hmm_continuity_pct.mean()
    out["hmm_cont_repaired"] = hv.hmm_continuity_pct.mean()
    delta = (hv.hmm_pointwise_acc - hv.classifier_only_pointwise_acc).to_numpy() * 100
    out["hmm_gain_pts_mean"] = float(delta.mean())
    out["hmm_gain_trips_improved"] = int((delta > 0).sum())
    out["hmm_gain_ci"] = bootstrap_ci(delta)
    out["hmm_acc_ci"] = bootstrap_ci(hv.hmm_pointwise_acc.to_numpy() * 100)
    out["hmm_acc_min"] = hv.hmm_pointwise_acc.min() * 100
    out["hmm_acc_max"] = hv.hmm_pointwise_acc.max() * 100
    out["gaps_repaired_total"] = int(hv.n_gaps_repaired.sum())
    out["gaps_unrepairable_total"] = int(hv.n_gaps_unrepairable.sum())

    fm = _csv("five_model_comparison.csv").set_index("Model")
    cv = fm["CV Macro F1"]
    out["cv_f1_best_minus_histgb"] = float(cv.max() - cv["Histogram Gradient Boosting"])
    out["train_time_ratio_mlp_over_histgb"] = float(fm.loc["Multi-Layer Perceptron (MLP)", "Train Time (s)"] / fm.loc["Histogram Gradient Boosting", "Train Time (s)"])
    test_f1 = fm["Student-Test Macro F1"]
    out["test_f1_spread"] = float(test_f1.max() - test_f1.min())
    top1 = fm["Student-Test Top-1 Accuracy"].astype(str).str.rstrip("%").astype(float)
    out["test_top1_min"], out["test_top1_max"] = float(top1.min()), float(top1.max())

    ev = json.load(open(os.path.join(R, "evaluator_predemo_run.json")))
    acc = np.array([e["metrics"]["top1_accuracy"] for e in ev]) * 100
    cont = np.array([e["metrics"]["route_continuity"] for e in ev])
    out["eval_n"] = len(ev)
    out["eval_acc_mean"], out["eval_acc_min"], out["eval_acc_max"] = float(acc.mean()), float(acc.min()), float(acc.max())
    out["eval_cont_mean"] = float(cont.mean())

    tv = _csv("tuned_vs_untuned.csv")
    out["tuned_cv_f1"] = float(tv.iloc[1]["CV Macro F1"])
    out["untuned_cv_f1"] = float(tv.iloc[0]["CV Macro F1"])
    out["tuned_test_top1"] = float(str(tv.iloc[1]["Student-Test Top-1 Accuracy"]).rstrip("%"))
    out["untuned_test_top1"] = float(str(tv.iloc[0]["Student-Test Top-1 Accuracy"]).rstrip("%"))
    return out


# (description, README text, actual-value lambda, expected, tolerance)
def checks(v: dict) -> list[tuple[str, str, float, float, float]]:
    return [
        ("classifier alone: pointwise accuracy (%)", "86.3%", v["clf_acc"], 86.3, 0.05),
        ("classifier alone: route continuity (%)", "76.8%", v["clf_cont"], 76.8, 0.05),
        ("+ HMM/Viterbi: pointwise accuracy (%)", "88.9%", v["hmm_acc"], 88.9, 0.05),
        ("+ HMM/Viterbi: route continuity (%)", "90.4%", v["hmm_cont_pre_repair"], 90.4, 0.05),
        ("+ repair: route continuity (%)", "99.0%", v["hmm_cont_repaired"], 99.0, 0.05),
        ("evaluator dry run: mean accuracy (%)", "86.3%", v["eval_acc_mean"], 86.3, 0.05),
        ("evaluator dry run: mean continuity (%)", "99.1%", v["eval_cont_mean"], 99.1, 0.05),
        ("evaluator dry run: min accuracy (%)", "62.4%", v["eval_acc_min"], 62.4, 0.05),
        ("evaluator dry run: max accuracy (%)", "95.2%", v["eval_acc_max"], 95.2, 0.05),
        ("HistGB within 0.04 macro F1 of the best (CV)", "<= 0.04", v["cv_f1_best_minus_histgb"], 0.0, 0.04),
        ("MLP trains about 19x slower than HistGB", "~19x", v["train_time_ratio_mlp_over_histgb"], 19.0, 0.5),
    ]


def render(v: dict, rows: list) -> str:
    ok = all(abs(a - e) <= tol for _, _, a, e, tol in rows)
    lines = [
        "# Headline numbers: README versus the saved result files",
        "",
        "Produced by `python scripts/verify_headline_numbers.py --write docs/results/headline-numbers.md`",
        "(inputs: `results/hmm_vs_classifier_studenttest.csv`, `results/five_model_comparison.csv`, `results/evaluator_predemo_run.json`,",
        "`results/tuned_vs_untuned.csv`). No dataset is needed. " + ("**All checks passed.**" if ok else "**MISMATCH FOUND.**"),
        "",
        "| What | README says | Recomputed | Tolerance | OK |",
        "|---|---|---|---|---|",
    ]
    for desc, readme, actual, expected, tol in rows:
        good = abs(actual - expected) <= tol
        lines.append(f"| {desc} | {readme} | {actual:.4f} | +/-{tol} around {expected} | {'yes' if good else '**NO**'} |")
    lo, hi = v["hmm_acc_ci"]
    glo, ghi = v["hmm_gain_ci"]
    lines += [
        "",
        "## How much to trust them (uncertainty, not in the README table)",
        "",
        f"* Only **{v['n_student_trips']} student-test trips**. Mean HMM pointwise accuracy {v['hmm_acc']:.2f}%, trip-level 95% bootstrap interval "
        f"**[{lo:.1f}%, {hi:.1f}%]**; per-trip range {v['hmm_acc_min']:.1f}% to {v['hmm_acc_max']:.1f}%.",
        f"* HMM gain over classifier-only: mean **{v['hmm_gain_pts_mean']:+.2f} points**, bootstrap interval [{glo:+.2f}, {ghi:+.2f}]; "
        f"improved on **{v['hmm_gain_trips_improved']} of {v['n_student_trips']}** trips.",
        f"* The repair stage patched {v['gaps_repaired_total']} gaps and left {v['gaps_unrepairable_total']} unrepairable (beyond the 400 m search radius) across these trips.",
        f"* The five model families span {v['test_top1_min']:.2f}% to {v['test_top1_max']:.2f}% student-test Top-1 and {v['test_f1_spread']:.4f} in test macro F1 "
        "(different metrics from the pointwise accuracy above, so do not compare the numbers directly); three of them are within 0.01 F1 of each other.",
        f"* Tuning: CV macro F1 {v['untuned_cv_f1']:.4f} -> {v['tuned_cv_f1']:.4f}; student-test Top-1 {v['untuned_test_top1']:.2f}% -> {v['tuned_test_top1']:.2f}% (a +{v['tuned_test_top1'] - v['untuned_test_top1']:.2f} point change, "
        "well inside trip-to-trip variation).",
        "* The evaluator numbers come from `results/evaluator_predemo_run.json`, produced through the API **before** the strict-continuity fix "
        "(see docs/00-gap-analysis.md G2): their continuity column used the looser 'shares a node' rule. The evaluator data is not in this repository, so they cannot be re-measured here.",
        "",
    ]
    return "\n".join(lines)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", help="write the markdown report to this path")
    a = ap.parse_args()
    v = compute()
    rows = checks(v)
    text = render(v, rows)
    print(text)
    if a.write:
        os.makedirs(os.path.dirname(a.write) or ".", exist_ok=True)
        with open(a.write, "w") as f:
            f.write(text)
    return 0 if all(abs(x - e) <= t for _, _, x, e, t in rows) else 1


if __name__ == "__main__":
    sys.exit(main())
