"""
Small, dataset-free reproduction (`make reproduce-small`). Runs in about a minute on a laptop.

What it checks, using ONLY files committed in this repository:
  1. model integrity: committed model pickles match results/model_checksums.sha256
  2. re-scores the committed tuned model on results/test_features.csv (191,600 candidate rows, 10 student-test trips)
     and compares Top-1 / macro F1 / log loss with results/tuned_vs_untuned.csv (the numbers quoted in the README)
  3. every README headline number matches the saved result files (scripts/verify_headline_numbers.py)
  4. a small trip-grouped cross-validation on those 10 trips for two model families, run TWICE to prove determinism

What it does NOT do: it cannot retrain the 80-trip model, rerun the HMM on real roads, or rebuild features,
because the raw course dataset (`Student folder/`) is not in the repository. See docs/03-build-run-test.md.
Exit status is non-zero if any check fails.
"""

from __future__ import annotations

import os
import sys
import time

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import f1_score, log_loss
from sklearn.preprocessing import StandardScaler

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import pathsnap_config as cfg
from model_io import load_model_bundle, verify_model_file
from model_training.splits import trip_grouped_splits
from scripts import verify_headline_numbers as vh


def top1(df: pd.DataFrame, p: np.ndarray) -> float:
    d = df.assign(prob=p).sort_values(["trip_id", "obs_idx", "prob"], ascending=[True, True, False])
    return float(d.groupby(["trip_id", "obs_idx"]).head(1)["label_y"].mean())


def grouped_cv(df: pd.DataFrame, make_model, scale: bool) -> dict:
    X, y, g = df[cfg.FEATURE_COLS].to_numpy(), df["label_y"].to_numpy(), df["trip_id"].to_numpy()
    f1s, t1s = [], []
    for tr, va in trip_grouped_splits(g, 5):
        Xtr, Xva = X[tr], X[va]
        if scale:
            sc = StandardScaler().fit(Xtr)
            Xtr, Xva = sc.transform(Xtr), sc.transform(Xva)
        m = make_model().fit(Xtr, y[tr])
        p = m.predict_proba(Xva)[:, 1]
        f1s.append(f1_score(y[va], (p >= 0.5).astype(int), average="macro"))
        t1s.append(top1(df.iloc[va], p))
    return {"cv_macro_f1": float(np.mean(f1s)), "cv_top1": float(np.mean(t1s))}


def main() -> int:
    failures: list[str] = []

    def check(name: str, ok: bool, detail: str) -> None:
        print(f"[{'PASS' if ok else 'FAIL'}] {name}: {detail}")
        if not ok:
            failures.append(name)

    t0 = time.time()
    for path in (cfg.TUNED_MODEL_PATH, cfg.BASELINE_MODEL_PATH):
        check(f"model checksum {os.path.basename(path)}", verify_model_file(path) is True, "matches results/model_checksums.sha256")

    te = pd.read_csv(cfg.TEST_FEATURES_CSV, dtype={"trip_id": str})
    bundle = load_model_bundle(cfg.TUNED_MODEL_PATH)
    p = bundle["model"].predict_proba(te[cfg.FEATURE_COLS].to_numpy())[:, 1]
    got = {"top1": top1(te, p) * 100, "f1": f1_score(te["label_y"], (p >= 0.5).astype(int), average="macro"), "ll": log_loss(te["label_y"], p)}
    ref = pd.read_csv(os.path.join(cfg.RESULTS_DIR, "tuned_vs_untuned.csv")).iloc[1]
    want = {"top1": float(str(ref["Student-Test Top-1 Accuracy"]).rstrip("%")), "f1": float(ref["Student-Test Macro F1"]), "ll": float(ref["Student-Test Log Loss"])}
    check("tuned model Top-1 on student-test", abs(got["top1"] - want["top1"]) < 0.01, f"recomputed {got['top1']:.2f}% vs saved {want['top1']:.2f}%")
    check("tuned model macro F1 on student-test", abs(got["f1"] - want["f1"]) < 0.0001, f"recomputed {got['f1']:.4f} vs saved {want['f1']:.4f}")
    check("tuned model log loss on student-test", abs(got["ll"] - want["ll"]) < 0.0001, f"recomputed {got['ll']:.4f} vs saved {want['ll']:.4f}")

    v = vh.compute()
    rows = vh.checks(v)
    bad = [d for d, _, a, e, tol in rows if abs(a - e) > tol]
    check("README headline numbers vs result files", not bad, f"{len(rows) - len(bad)}/{len(rows)} match" + (f"; mismatches: {bad}" if bad else ""))

    makers = {
        "HistGradientBoosting (defaults of the benchmark)": (lambda: HistGradientBoostingClassifier(max_iter=100, learning_rate=0.08, l2_regularization=0.1, random_state=cfg.SEED), False),
        "Logistic Regression": (lambda: LogisticRegression(max_iter=1000, class_weight="balanced", random_state=cfg.SEED), True),
    }
    print("\nSmall trip-grouped CV on the 10 committed student-test trips (NOT the headline protocol: 10 trips, 5 folds of 2 trips):")
    rows_out = []
    for name, (mk, scale) in makers.items():
        a = grouped_cv(te, mk, scale)
        b = grouped_cv(te, mk, scale)
        check(f"deterministic {name}", a == b, f"two runs identical: CV macro F1 {a['cv_macro_f1']:.4f}, CV Top-1 {a['cv_top1'] * 100:.2f}%")
        rows_out.append({"model": name, **a})
    out_dir = os.path.join(cfg.REPO_ROOT, "build", "reproduce_small")
    os.makedirs(out_dir, exist_ok=True)
    pd.DataFrame(rows_out).to_csv(os.path.join(out_dir, "small_cv.csv"), index=False)
    print(f"\nWrote {os.path.join('build', 'reproduce_small', 'small_cv.csv')}; finished in {time.time() - t0:.0f} s")
    print("ALL CHECKS PASSED" if not failures else f"FAILED: {failures}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
