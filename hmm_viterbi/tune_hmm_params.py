"""
HMM (sigma, beta) sweep on the student-test partition ONLY (never evaluator_test).
Context prep (candidate gen + scoring + graph) runs once per trip; each (sigma, beta)
decode reuses it. Selection rule: maximise mean pointwise accuracy first (the quantity
the classifier+HMM is actually trying to get right), break ties/near-ties by repaired
continuity, so continuity is never bought with per-point accuracy.
"""
import itertools
import os
import sys

import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import pathsnap_config as cfg
from hmm_viterbi.viterbi import decode_viterbi, prepare_trip_context

SIGMAS = [5.0, 10.0, 15.0, 25.0]
BETAS = [25.0, 50.0, 100.0, 200.0, 400.0]


DEFAULT_SWEEP_CSV = os.path.join(cfg.RESULTS_DIR, "hmm_param_sweep.csv")


def sweep(base_dir=None, model_path=cfg.TUNED_MODEL_PATH, output=DEFAULT_SWEEP_CSV, sigmas=None, betas=None):
    """Grid-searches (sigma, beta); returns the sorted results table (best first).

    ``sigmas`` / ``betas`` default to the module grids; they can be overridden (e.g. for tests).
    Trips whose context cannot be built (no candidates) are skipped; an empty set raises ValueError.
    """
    base_dir = base_dir or cfg.partition_dir("student_test")
    sigmas = SIGMAS if sigmas is None else sigmas
    betas = BETAS if betas is None else betas
    trips = sorted(t for t in os.listdir(base_dir) if os.path.isdir(os.path.join(base_dir, t)))
    ctxs = [prepare_trip_context(t, base_dir, model_path) for t in trips]
    ctxs = [c for c in ctxs if "error" not in c]
    if not ctxs:
        raise ValueError(f"no usable trips found in {base_dir}")
    rows = []
    for sigma, beta in itertools.product(sigmas, betas):
        res = [decode_viterbi(c, sigma=sigma, beta=beta) for c in ctxs]
        rows.append({
            "sigma": sigma, "beta": beta,
            "mean_pointwise_acc": sum(r["pointwise_accuracy"] for r in res) / len(res),
            "mean_pre_repair_continuity": sum(r["pre_repair_route_continuity_pct"] for r in res) / len(res),
            "mean_repaired_continuity": sum(r["route_continuity_pct"] for r in res) / len(res),
            "gaps_repaired": sum(r["n_gaps_repaired"] for r in res),
            "gaps_unrepairable": sum(r["n_gaps_unrepairable"] for r in res),
        })
        print(rows[-1])
    df = pd.DataFrame(rows).sort_values(["mean_pointwise_acc", "mean_repaired_continuity"], ascending=False)
    df.to_csv(output, index=False)
    print("\nTop 5:\n", df.head(5).to_string(index=False))
    return df


if __name__ == "__main__":
    sweep()
