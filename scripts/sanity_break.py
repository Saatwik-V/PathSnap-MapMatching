"""
Mutation sanity check: deliberately breaks the code in small ways and confirms the tests FAIL ("caught").

    python scripts/sanity_break.py [--write docs/results/sanity-breaks.txt]

Each mutation edits one source file in place, runs the relevant tests, then restores the file (also on Ctrl-C).
Refuses to run if a target file has uncommitted changes, so it can never lose work. A mutation that is "SURVIVED"
means a test is too weak and the script exits 1.
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# (name, file, old text, new text, pytest selector)
MUTATIONS = [
    ("Viterbi ignores the transition term", "hmm_viterbi/viterbi.py", "return max(np.exp(-abs(d_graph - d_gc) / beta), MIN_PROB)", "return 0.5", "tests/test_viterbi.py"),
    ("Viterbi takes the WORST predecessor", "hmm_viterbi/viterbi.py", "if score > best_score:", "if score < best_score or best_prev is None:", "tests/test_viterbi.py"),
    ("Gap repair no longer splices bridge arcs", "hmm_viterbi/viterbi.py", "        repaired.extend(bridge_arcs)\n", "", "tests/test_viterbi.py"),
    ("Gap repair search radius removed (400 m -> 1e9)", "pathsnap_config.py", "GRAPH_SEARCH_CUTOFF_M: float = 400.0", "GRAPH_SEARCH_CUTOFF_M: float = 1e9", "tests/test_viterbi.py"),
    ("Strict continuity replaced by the old 'shares a node' rule", "api/utils.py", "    return round(_strict_continuity_pct(collapsed, endpoints), 2)", "    return compute_route_continuity_undirected(predicted_arcs, arcs_df)", "tests/test_metrics.py"),
    ("Accuracy counts predictions that are NOT on the route", "api/utils.py", "correct_points = sum(1 for arc in point_predicted_arcs if arc in gt_arc_set)", "correct_points = sum(1 for arc in point_predicted_arcs if arc not in gt_arc_set)", "tests/test_metrics.py"),
    ("Projection no longer clamped to the segment", "data_processing/candidate_gen.py", "t_clamped = max(0.0, min(1.0, proj))", "t_clamped = proj", "tests/test_candidates.py"),
    ("Heading error ignores direction (always 0)", "data_processing/candidate_gen.py", "heading_error = min(h_diff, 360.0 - h_diff)", "heading_error = 0.0", "tests/test_candidates.py"),
    ("Candidate label always 0", "data_processing/candidate_gen.py", "is_true_route = 1 if arc_id in route_arcs else 0", "is_true_route = 0", "tests/test_candidates.py"),
    ("Speed uses no time floor", "feature_engineering/extract_features.py", "speed_mps = disp / np.maximum(delta_t, 0.1)", "speed_mps = disp / np.maximum(delta_t, 1e-9)", "tests/test_features.py"),
    ("Feature list loses one feature", "pathsnap_config.py", '    "traversal_time_est",\n]', "]", "tests/test_features.py"),
    ("API accepts any trip id (validation removed)", "api/main.py", "    pattern=cfg.TRIP_ID_PATTERN.pattern,\n    min_length=8,\n    max_length=8,\n", "", "tests/test_api.py"),
    ("API returns raw exception text in 500s", "api/main.py", 'detail="Internal error while processing this trip; see the server log."', "detail=str(exc)", "tests/test_api.py"),
    ("API reveals reference route for evaluator trips", "api/main.py", '**({} if is_evaluator_trip else {"reference_route"', '**({} if False else {"reference_route"', "tests/test_api.py"),
    ("CORS allows credentials again", "api/main.py", "allow_credentials=False", "allow_credentials=True", "tests/test_api.py"),
    ("Model integrity check skipped", "model_io.py", "    verify_model_file(path, manifest_path)\n", "", "tests/test_model_io.py tests/test_api.py"),
    ("Split guard disabled", "model_training/splits.py", "        if shared:", "        if False:", "tests/test_splits.py"),
    ("HMM sweep sorts ascending", "hmm_viterbi/tune_hmm_params.py", "ascending=False)", "ascending=True)", "tests/test_hmm_tuning.py"),
]


def git_clean(path: str) -> bool:
    return subprocess.run(["git", "diff", "--quiet", "--", path], cwd=ROOT).returncode == 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--write")
    args = ap.parse_args()
    lines, survived = [], 0
    for name, rel, old, new, tests in MUTATIONS:
        path = os.path.join(ROOT, rel)
        if not git_clean(rel):
            print(f"refusing: {rel} has uncommitted changes (commit first)")
            return 2
        src = open(path).read()
        if old not in src:
            print(f"mutation target not found for '{name}' in {rel}")
            return 2
        try:
            open(path, "w").write(src.replace(old, new, 1))
            r = subprocess.run([sys.executable, "-m", "pytest", "-x", "-q", "-p", "no:cacheprovider", *tests.split()], cwd=ROOT, capture_output=True, text=True)
        finally:
            open(path, "w").write(src)
        caught = r.returncode != 0
        survived += 0 if caught else 1
        first_fail = next((ln for ln in r.stdout.splitlines() if ln.startswith("FAILED")), "").split(" - ")[0].replace("FAILED ", "")
        lines.append(f"{'CAUGHT  ' if caught else 'SURVIVED'} | {name} | {rel} | {first_fail or '-'}")
        print(lines[-1])
    summary = f"\n{len(MUTATIONS) - survived}/{len(MUTATIONS)} deliberate breakages were caught by the tests."
    print(summary)
    if args.write:
        with open(args.write, "w") as f:
            f.write("status   | deliberate breakage | file | first failing test\n" + "\n".join(lines) + "\n" + summary + "\n")
    return 1 if survived else 0


if __name__ == "__main__":
    sys.exit(main())
