"""
Builds and verifies the STORY data for the public PathSnap demo: per-stage, per-fix results and the decision inspector.

    PATHSNAP_STUDENT_DIR=/path/to/student_test python scripts/build_story_data.py            # maintainer: re-run the pipeline, write story/<id>.json
    PATHSNAP_STUDENT_DIR=/path/to/student_test python scripts/build_story_data.py --check    # maintainer: rebuild, fail if the files on disk differ
    python scripts/build_story_data.py --check                                              # anyone, CI: verify the committed files (no raw data needed)

Run it BEFORE `scripts/build_replay_data.py` (that script reads the story files to fill index.json, summary.json and MANIFEST.json).

Two modes, and why CI stays green without the course data
  * Maintainer build (environment variable PATHSNAP_STUDENT_DIR names the course folder `student_test`, which holds
    <id>/<id>.{track,nodes,arcs,route} for the ten trips; validated, no path is taken from the command line). The project's own
    pipeline is re-run with NO change to the algorithm: hmm_viterbi.viterbi.prepare_trip_context and decode_viterbi, the committed tuned
    classifier, the project's candidate_gen for the checks. A trip is published at level "full" only if the re-run equals every saved
    number (accuracy, continuity before and after repair, gaps repaired and unrepairable, wrong points, reverse-twin share, wrong runs,
    longest wrong run) and the saved route arc for arc; otherwise the build raises Discrepancy and writes nothing.
  * Verification (no raw data; this is what CI runs): the committed story files are the source of truth. They are re-checked against
    the saved result CSVs, against results/test_features.csv scored with the committed model (the nearest-road and classifier stages and
    the inspector are recomputed in full), and for internal consistency (route continuity recomputed from the published arcs, counts,
    alignment). The sha256 of every file is recorded in MANIFEST.json by build_replay_data.py and tested.

Candidate table. The raw course files cannot regenerate results/test_features.csv byte for byte: cKDTree breaks ties between equidistant
arc midpoints (the two directions of a street share a midpoint) in an order that depends on the SciPy build, so with another SciPy
the 10 candidates of some fixes come out in a different order, and at the 10th place sometimes as a different arc. The saved table
is the candidate set the saved results were produced from, so the re-run feeds it to the project's unchanged pipeline together
with the raw road network, track and route. The build checks that the saved table is a valid output of the project's candidate_gen
on the raw files (every geometric feature equal, the 10 arcs are 10 nearest midpoints up to those ties).
Needs numpy, pandas, scikit-learn, scipy and networkx (all in requirements.txt). Deterministic.
"""

from __future__ import annotations

import argparse
import functools
import hashlib
import json
import os
import sys
from collections.abc import Mapping
from pathlib import Path
from unittest import mock

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import networkx as nx  # noqa: E402
import scipy  # noqa: E402
from scipy.spatial import cKDTree  # noqa: E402

import hmm_viterbi.viterbi as viterbi_mod  # noqa: E402
import pathsnap_config as cfg  # noqa: E402
from data_processing.candidate_gen import process_trip_candidates  # noqa: E402
from hmm_viterbi.viterbi import GraphDistanceIndex, decode_viterbi, prepare_trip_context  # noqa: E402
from model_io import load_model_bundle  # noqa: E402
from scripts.build_replay_data import (  # noqa: E402
    MAPS,
    OUT,
    Discrepancy,
    NodeTable,
    dumps,
    pair_up,
    parse_folium,
    read_csv,
)

SCHEMA_VERSION = 1
K = cfg.K_CANDIDATES
STUDENT_DIR_ENV = "PATHSNAP_STUDENT_DIR"
RAW_EXTENSIONS = ("track", "nodes", "arcs", "route")
KCHECK = 40  # candidate_gen is asked for the 40 nearest midpoints when the saved candidates are checked (ties never span more)
TWIN_TOL = 0.011
MAX_STORY_BYTES = 150_000
STAGE_LABELS = {
    "nearest": "Nearest road",
    "classifier": "Classifier alone",
    "hmm": "+ HMM and Viterbi",
    "repair": "+ Connectivity repair",
}
SCORING = (
    "A fix is right (0) when the arc the stage chose for it is anywhere on the trip's reference route (the project's label_y: set "
    "membership, timing ignored). Otherwise it is wrong (1), or wrong_reverse_twin (2) when the chosen arc is not on the route but the "
    "opposite-direction arc of a route arc (the other side of the same street). Counts and running_correct cover ALL observations."
)
EMISSION_FORMULA = "prob * exp(-dist_m^2 / (2 * sigma_m^2)), floored at 1e-6 (hmm_viterbi/viterbi.py); not normalised"


# --------------------------------------------------------------------------------------
# Scoring the committed classifier on the saved candidate table
# --------------------------------------------------------------------------------------
def score_test_features() -> pd.DataFrame:
    te = pd.read_csv(cfg.TEST_FEATURES_CSV, dtype={"trip_id": str})
    bundle = load_model_bundle(cfg.TUNED_MODEL_PATH)
    x = te[cfg.FEATURE_COLS].to_numpy()
    if bundle.get("scaler") is not None:
        x = bundle["scaler"].transform(x)
    te["prob"] = bundle["model"].predict_proba(x)[:, 1]
    return te.sort_values(["trip_id", "obs_idx", "candidate_rank"], kind="stable").reset_index(drop=True)


def cand_matrix(trip: pd.DataFrame, col: str) -> np.ndarray:
    n = int(trip["obs_idx"].max()) + 1
    if len(trip) != n * K:
        raise Discrepancy(f"trip {trip['trip_id'].iloc[0]}: expected {K} candidates per observation")
    return trip[col].to_numpy().reshape(n, K)


def twin_of_route_signature(m: dict[str, np.ndarray]) -> np.ndarray:
    """(n, K) bool: candidate is NOT on the route but its opposite-direction twin (same length and distance, start and end
    distances swapped) is a candidate that IS on the route. Both twins of a street share the same arc midpoint, so they appear together."""
    on = m["label_y"] == 1
    out = np.zeros_like(on)
    for i in range(K):
        for j in range(K):
            if i == j:
                continue
            same = (
                (np.abs(m["arc_length"][:, i] - m["arc_length"][:, j]) <= TWIN_TOL)
                & (np.abs(m["perp_dist"][:, i] - m["perp_dist"][:, j]) <= TWIN_TOL)
                & (np.abs(m["dist_to_start"][:, i] - m["dist_to_end"][:, j]) <= TWIN_TOL)
                & (np.abs(m["dist_to_end"][:, i] - m["dist_to_start"][:, j]) <= TWIN_TOL)
            )
            out[:, i] |= same & on[:, j] & ~on[:, i]
    return out



def repair_with_index(seq: list[int], g: nx.DiGraph, ends: dict, dist: GraphDistanceIndex) -> tuple[list[int], list[int]]:
    """The loop of hmm_viterbi.viterbi.repair_route_gaps, additionally returning the route position of every input arc."""
    out = [seq[0]]
    at = [0]
    for a, b in zip(seq[:-1], seq[1:]):
        if a == b:
            at.append(len(out) - 1)
            continue
        if ends[a][1] == ends[b][0]:
            out.append(b)
            at.append(len(out) - 1)
            continue
        path = dist.node_path(a, b, ends)
        if path:
            for u, v in zip(path[:-1], path[1:]):
                data = g.get_edge_data(u, v)
                if data is not None and "arc_id" in data:
                    out.append(data["arc_id"])
        out.append(b)
        at.append(len(out) - 1)
    return out, at


def dedupe(seq: list[int]) -> tuple[list[int], list[int]]:
    arcs: list[int] = []
    at: list[int] = []
    for a in seq:
        if not arcs or arcs[-1] != a:
            arcs.append(a)
        at.append(len(arcs) - 1)
    return arcs, at


def continuity(seq: list[int], ends: dict) -> float:
    if len(seq) < 2:
        return 100.0
    ok = sum(1 for a, b in zip(seq[:-1], seq[1:]) if a == b or ends[a][1] == ends[b][0])
    return 100.0 * ok / (len(seq) - 1)




# --------------------------------------------------------------------------------------
# The raw course files (maintainer only): validated location, nothing is taken from the command line
# --------------------------------------------------------------------------------------
def raw_file(root: Path, tid: str, ext: str) -> Path:
    return root / tid / f"{tid}.{ext}"


def student_dir_from_env(ids: list[str], environ: Mapping[str, str] | None = None) -> Path | None:
    """The folder named by PATHSNAP_STUDENT_DIR, or None when the variable is not set.
    Must be an existing directory that holds <id>/<id>.{track,nodes,arcs,route} for every trip id; each file must be a regular file that
    stays inside that directory once symbolic links are resolved. Anything else raises Discrepancy (nothing is read or written)."""
    value = (os.environ if environ is None else environ).get(STUDENT_DIR_ENV, "").strip()
    if not value:
        return None
    root = Path(value).resolve()
    if not root.is_dir():
        raise Discrepancy(f"{STUDENT_DIR_ENV} is not an existing directory")
    for tid in ids:
        if not cfg.TRIP_ID_PATTERN.match(tid):
            raise Discrepancy(f"unexpected trip id {tid!r}")
        for ext in RAW_EXTENSIONS:
            f = raw_file(root, tid, ext).resolve()
            if not f.is_file() or not f.is_relative_to(root):
                raise Discrepancy(f"{STUDENT_DIR_ENV}: expected a regular file {tid}/{tid}.{ext} inside the folder")
    return root


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_candidates_against_raw(tid: str, trip: pd.DataFrame, root: Path) -> tuple[str, dict]:
    """The saved candidate table must be a valid output of the project's own candidate_gen on the raw files.
    Every saved (observation, arc) row is looked up in candidate_gen's output for the 40 nearest midpoints (the project's function,
    unchanged): the six geometric features, the timestamp and label_y must be equal. And the 10 saved arcs of every fix must have the
    same sorted midpoint distances as the 10 nearest arcs (so they are a valid choice among equidistant arcs). Returns the check text
    and, for the console only, how many fixes have the candidate order of the saved table under the SciPy installed here."""
    n_obs = int(trip["obs_idx"].max()) + 1
    base = str(root)
    gen = process_trip_candidates(tid, base_dir=base, k_candidates=KCHECK)
    cols = ["perp_dist", "proj_ratio", "heading_error", "arc_length", "dist_to_start", "dist_to_end"]
    merged = trip[["obs_idx", "candidate_arc_id", "timestamp", "label_y", *cols]].merge(
        gen[["obs_idx", "candidate_arc_id", "timestamp", "label_y", *cols]], on=["obs_idx", "candidate_arc_id"], how="left", suffixes=("", "_gen")
    )
    if len(merged) != len(trip) or merged["perp_dist_gen"].isna().any():
        raise Discrepancy(f"{tid}: {int(merged['perp_dist_gen'].isna().sum())} saved candidate rows are not among candidate_gen's {KCHECK} nearest arcs")
    for c in cols:
        if float(np.abs(merged[c] - merged[c + "_gen"]).max()) > 0.0051:
            raise Discrepancy(f"{tid}: saved feature {c} differs from candidate_gen on the raw files")
    if not (np.array_equal(merged["label_y"], merged["label_y_gen"]) and np.allclose(merged["timestamp"], merged["timestamp_gen"], atol=1e-6)):
        raise Discrepancy(f"{tid}: saved label_y or timestamp differs from the raw files")
    # midpoint ranking, with the same projection and tree as candidate_gen
    track = pd.read_csv(raw_file(root, tid, "track"), sep=r"\s+", header=None, names=["lon", "lat", "time"])
    nodes = pd.read_csv(raw_file(root, tid, "nodes"), sep=r"\s+", header=None, names=["lon", "lat"])
    arcs = pd.read_csv(raw_file(root, tid, "arcs"), sep=r"\s+", header=None, names=["u", "v"])
    lat_m = cfg.METERS_PER_DEG_LAT
    lon_m = lat_m * np.cos(np.radians(track["lat"].mean()))
    nx_, ny_ = nodes["lon"].to_numpy() * lon_m, nodes["lat"].to_numpy() * lat_m
    mid = np.column_stack([(nx_[arcs["u"]] + nx_[arcs["v"]]) * 0.5, (ny_[arcs["u"]] + ny_[arcs["v"]]) * 0.5])
    pts = np.column_stack([track["lon"].to_numpy() * lon_m, track["lat"].to_numpy() * lat_m])
    nearest_d, first = cKDTree(mid).query(pts, k=K)  # exactly the query candidate_gen makes
    ids = trip.sort_values(["obs_idx", "candidate_rank"])["candidate_arc_id"].to_numpy().reshape(n_obs, K)
    saved_d = np.sort(np.hypot(*(mid[ids] - pts[:, None, :]).transpose(2, 0, 1)), axis=1)
    if not np.allclose(saved_d, nearest_d, atol=1e-6):
        raise Discrepancy(f"{tid}: the saved candidates are not the 10 nearest arc midpoints on the raw files")
    info = {
        "n_obs": n_obs,
        "same_order": int((first == ids).all(axis=1).sum()),
        "same_set": int((np.sort(first, axis=1) == np.sort(ids, axis=1)).all(axis=1).sum()),
    }
    text = (
        f"saved candidate table = project candidate_gen on the raw files: all {len(trip)} rows have equal geometric features, timestamp and label_y; "
        f"the {K} saved arcs of all {n_obs} fixes are the {K} nearest arc midpoints (ties between equidistant arcs may be ordered differently)"
    )
    return text, info


# --------------------------------------------------------------------------------------
# One trip
# --------------------------------------------------------------------------------------
def sig6(x: float) -> float:
    return float(f"{x:.6g}")


def stage_flags(picked_label: np.ndarray, picked_twin: np.ndarray) -> np.ndarray:
    return np.where(picked_label == 1, 0, np.where(picked_twin, 2, 1)).astype(int)


def wrong_runs(flags: np.ndarray) -> list[int]:
    """Lengths of maximal runs of consecutive wrong observations (model_evaluation/analyze_direction_errors.py)."""
    return [len(x) for x in "".join("1" if f else "0" for f in flags).split("0") if x]


def stage_block(label: str, flags: np.ndarray, shown: list[int]) -> dict:
    n = len(flags)
    correct = (flags == 0).astype(int)
    run = np.cumsum(correct)
    runs = wrong_runs(flags)
    return {
        "label": label,
        "n_correct": int(correct.sum()),
        "accuracy": round(float(correct.sum()) / n, 6),
        "n_wrong": int(n - correct.sum()),
        "n_wrong_reverse_twin": int((flags == 2).sum()),
        "n_wrong_runs": len(runs),
        "longest_wrong_run": max(runs) if runs else 0,
        "code": [int(flags[i]) for i in shown],
        "running_correct": [int(run[i]) for i in shown],
    }


def points_stages(tid: str, mats: dict[str, np.ndarray], hv: dict, shown: list[int], twin_sig: np.ndarray) -> tuple[dict, dict, list[dict]]:
    """Nearest-road and classifier stages for ALL observations, from the saved candidate table and the committed model."""
    label, prob = mats["label_y"], mats["prob"]
    n_obs = label.shape[0]
    rows = np.arange(n_obs)
    clf_pick = prob.argmax(1)  # first maximum, nearest-first order (ties do not occur)
    near_pick = np.zeros(n_obs, dtype=int)
    clf_label = label[rows, clf_pick]
    clf_acc = float(clf_label.mean())
    if abs(clf_acc - float(hv["classifier_only_pointwise_acc"])) > 5.1e-7:
        raise Discrepancy(f"{tid}: re-run classifier accuracy {clf_acc} != saved {hv['classifier_only_pointwise_acc']}")
    checks = [
        {"check": f"classifier-alone accuracy re-run on all {n_obs} observations = results/hmm_vs_classifier_studenttest.csv ({clf_acc:.6f})", "ok": True},
        {"check": f"{n_obs} observations, {K} candidates each; nearest road = candidate_rank 0", "ok": True},
    ]
    stages = {
        "nearest": stage_block(STAGE_LABELS["nearest"], stage_flags(label[rows, near_pick], twin_sig[rows, near_pick]), shown),
        "classifier": stage_block(STAGE_LABELS["classifier"], stage_flags(clf_label, twin_sig[rows, clf_pick]), shown),
    }
    return stages, {"clf_pick": clf_pick, "near_pick": near_pick, "clf_label": clf_label}, checks


def inspector_block(mats: dict[str, np.ndarray], twin_sig: np.ndarray, clf_pick: np.ndarray, shown: list[int], geo: dict | None) -> dict:
    """Decision inspector: about every 10th shown fix, at least 40 per trip. `geo` (full trips) adds the HMM pick and candidate geometry."""
    prob = mats["prob"]
    stride = max(1, min(10, len(shown) // 40))
    fixes = shown[::stride]
    emis = np.maximum(prob * np.exp(-(mats["perp_dist"] ** 2) / (2 * cfg.HMM_SIGMA_M**2)), 1e-6)
    insp = []
    for o in fixes:
        item = {
            "prob": [round(float(x), 4) for x in prob[o]],
            "emission": [sig6(float(x)) for x in emis[o]],
            "dist_m": [float(x) for x in mats["perp_dist"][o]],
            "on_route": [int(x) for x in mats["label_y"][o]],
            "reverse_of_route": [int(x) for x in twin_sig[o]],
            "pick_classifier": int(clf_pick[o]),
        }
        if geo is not None:
            us, vs = [], []
            for r_ in range(K):
                u, v = geo["ends"][int(mats["candidate_arc_id"][o, r_])]
                us.append(geo["nodes"].add(geo["coords"][u]))
                vs.append(geo["nodes"].add(geo["coords"][v]))
            item["pick_hmm"] = int(geo["pick_hmm"][o])
            item["u"], item["v"] = us, vs
        insp.append(item)
    return {"k": K, "sigma_m": cfg.HMM_SIGMA_M, "beta_m": cfg.HMM_BETA_M, "emission_formula": EMISSION_FORMULA, "fixes": fixes, "cands": insp}


def build_full_stages(tid: str, trip: pd.DataFrame, mats: dict[str, np.ndarray], parsed: dict, hv: dict, da: dict, root: Path, shown: list[int]) -> dict:
    """Re-runs the project's pipeline on the raw files and returns everything the "full" level adds. Raises Discrepancy on any difference."""
    n_obs = int(trip["obs_idx"].max()) + 1
    checks: list[dict] = []

    def ok(text: str) -> None:
        checks.append({"check": text, "ok": True})

    def close(a: float, b: float, what: str, tol: float = 1e-6) -> None:
        if abs(a - b) > tol:
            raise Discrepancy(f"{tid}: re-run {what} {a} != saved {b}")

    text, info = check_candidates_against_raw(tid, trip, root)
    ok(text)
    print(f"    candidate order under SciPy {scipy.__version__}: {info['same_order']} of {info['n_obs']} fixes in the saved order, {info['same_set']} with the saved arc set", flush=True)

    # The project's own pipeline, unchanged: candidates (saved table), classifier, graph from the raw files, great-circle steps from the raw track.
    saved = trip.drop(columns=["prob"]).copy()
    with mock.patch.object(viterbi_mod, "extract_features_for_trip", lambda trip_id, base_dir, k_candidates=K: saved.copy()):
        ctx = prepare_trip_context(tid, base_dir=str(root), model_path=cfg.TUNED_MODEL_PATH)
    r = decode_viterbi(ctx)
    ends: dict[int, tuple[int, int]] = ctx["arc_endpoints"]
    g: nx.DiGraph = ctx["G"]
    dist: GraphDistanceIndex = ctx["dist_index"]
    nodes_df = pd.read_csv(raw_file(root, tid, "nodes"), sep=r"\s+", header=None, names=["lon", "lat"])
    coords = {i: (float(la), float(lo)) for i, (lo, la) in enumerate(zip(nodes_df["lon"], nodes_df["lat"], strict=True))}
    route_file = pd.read_csv(raw_file(root, tid, "route"), sep=r"\s+", header=None, names=["arc_id"])["arc_id"].tolist()
    route_set = set(route_file)
    ids = mats["candidate_arc_id"]
    if route_set != {int(a) for a in ctx["route_arcs"]} or any((int(a) in route_set) != bool(y) for a, y in zip(ids.ravel(), mats["label_y"].ravel(), strict=True)):
        raise Discrepancy(f"{tid}: route file and saved labels disagree")
    # The context the project built must carry the saved candidates and the same probabilities as the story's scoring.
    for o in range(n_obs):
        got = {int(a): p for a, p, _ in ctx["candidates_per_t"][o]}
        if set(got) != {int(a) for a in ids[o]} or any(abs(got[int(a)] - float(mats["prob"][o, j])) > 1e-9 for j, a in enumerate(ids[o])):
            raise Discrepancy(f"{tid}: pipeline context differs from the saved candidate table at observation {o}")
    ok(f"pipeline context built by the project's prepare_trip_context from the raw files: candidates and classifier probabilities of all {n_obs} fixes equal the saved table")

    hmm_seq = [int(a) for a in r["predicted_arc_ids"]]
    clf_seq = [int(a) for a in r["classifier_only_arc_ids"]]
    near_seq = [int(ids[o, 0]) for o in range(n_obs)]
    close(r["pointwise_accuracy"], float(hv["hmm_pointwise_acc"]), "HMM accuracy", 5e-7)
    close(r["classifier_only_pointwise_accuracy"], float(hv["classifier_only_pointwise_acc"]), "classifier accuracy", 5e-7)
    close(r["route_continuity_pct"], float(hv["hmm_continuity_pct"]), "continuity after repair")
    close(r["pre_repair_route_continuity_pct"], float(hv["pre_repair_hmm_continuity_pct"]), "continuity before repair")
    close(r["classifier_only_route_continuity_pct"], float(hv["classifier_only_continuity_pct"]), "classifier-only continuity")
    close(r["n_gaps_repaired"], int(hv["n_gaps_repaired"]), "gaps repaired", 0)
    close(r["n_gaps_unrepairable"], int(hv["n_gaps_unrepairable"]), "gaps unrepairable", 0)
    close(r["n_timesteps"], int(hv["n_timesteps"]), "number of observations", 0)
    ok(f"HMM re-run on the raw course files = saved: accuracy {r['pointwise_accuracy']:.6f}, continuity {r['route_continuity_pct']:.4f}% after and "
       f"{r['pre_repair_route_continuity_pct']:.4f}% before repair, gaps repaired {r['n_gaps_repaired']}, unrepairable {r['n_gaps_unrepairable']}")
    ok(f"classifier-alone continuity re-run = saved ({r['classifier_only_route_continuity_pct']:.4f}%)")

    # Reverse twins and wrong runs, by the rule of model_evaluation/analyze_direction_errors.py (node ids of the raw network).
    reverse_twins = {(v, u) for u, v in (ends[a] for a in route_set)}

    def flags_of(seq: list[int]) -> np.ndarray:
        return np.array([0 if a in route_set else (2 if ends[a] in reverse_twins else 1) for a in seq], dtype=int)

    hmm_flags, clf_flags, near_flags = flags_of(hmm_seq), flags_of(clf_seq), flags_of(near_seq)
    wrong = int((hmm_flags != 0).sum())
    runs = wrong_runs(hmm_flags)
    close(wrong, int(da["wrong_points"]), "wrong points", 0)
    close(round((hmm_flags == 2).sum() / max(1, wrong), 4), float(da["wrong_that_are_reverse_twin"]), "reverse-twin share", 5e-5)
    close(max(runs) if runs else 0, int(da["longest_wrong_run"]), "longest wrong run", 0)
    close(len(runs), int(da["wrong_runs"]), "number of wrong runs", 0)
    ok(f"HMM wrong points ({wrong}), reverse-twin share ({(hmm_flags == 2).sum() / max(1, wrong):.4f}), wrong runs ({len(runs)}) and longest run ({max(runs) if runs else 0}) = results/direction_error_analysis.csv")

    # Routes in the saved map: reference route (route file order) and PathSnap route (repaired) must be the saved polylines, arc for arc.
    def coords_of(a: int) -> tuple[tuple[float, float], tuple[float, float]]:
        u, v = ends[a]
        return coords[u], coords[v]

    def rounded(pairs) -> list:
        return [(tuple(round(x, 6) for x in u), tuple(round(x, 6) for x in v)) for u, v in pairs]

    repaired, hmm_at_repair = repair_with_index(hmm_seq, g, ends, dist)
    if repaired != [int(a) for a in r["repaired_route_arc_ids"]]:
        raise Discrepancy(f"{tid}: repaired route differs between the story build and decode_viterbi")
    if rounded(coords_of(a) for a in repaired) != rounded(pair_up(parsed["pred_flat"])):
        raise Discrepancy(f"{tid}: re-run repaired route is not the red route of the saved map")
    ok(f"repaired route ({len(repaired)} arcs) equals the saved PathSnap route in results/maps arc for arc")
    if rounded(coords_of(a) for a in route_file) != rounded(pair_up(parsed["truth_flat"])):
        raise Discrepancy(f"{tid}: route file is not the green reference route of the saved map")
    ok(f"reference route ({len(route_file)} arcs) of the raw route file equals the saved reference route in results/maps arc for arc")
    track = pd.read_csv(raw_file(root, tid, "track"), sep=r"\s+", header=None, names=["lon", "lat", "time"])
    for lat, lon, i, _, _ in parsed["gps"]:
        if (round(float(track["lat"].iloc[i]), 6), round(float(track["lon"].iloc[i]), 6)) != (round(lat, 6), round(lon, 6)):
            raise Discrepancy(f"{tid}: GPS point {i} of the saved map is not the raw track point")
    ok(f"the {len(parsed['gps'])} GPS points shown in the saved map equal the raw track points")

    # The earlier signature rule (used by the published-file verification without raw data) must agree with the project's rule.
    twin_sig = twin_of_route_signature(mats)
    rows = np.arange(n_obs)
    clf_pick = mats["prob"].argmax(1)
    sig_flags = stage_flags(mats["label_y"][rows, clf_pick], twin_sig[rows, clf_pick])
    near_sig = stage_flags(mats["label_y"][rows, 0], twin_sig[rows, 0])
    if not (np.array_equal(sig_flags, clf_flags) and np.array_equal(near_sig, near_flags)):
        raise Discrepancy(f"{tid}: reverse-twin signature rule differs from the project's rule on {int((sig_flags != clf_flags).sum() + (near_sig != near_flags).sum())} fixes")
    ok(f"reverse-twin signature rule (saved features only) = the project's node rule on all {n_obs} classifier and nearest-road picks")

    nodes = NodeTable()

    def route_block(seq: list[int]) -> dict:
        flat: list[int] = []
        for a in seq:
            u, v = coords_of(a)
            flat += [nodes.add(u), nodes.add(v)]
        return {"arcs": flat, "n_arcs": len(seq)}

    hmm_arcs, hmm_at = dedupe(hmm_seq)
    near_arcs, near_at = dedupe(near_seq)
    clf_arcs, clf_at = dedupe(clf_seq)
    blocks = {
        "nearest": (near_flags, near_arcs, near_at, continuity(near_seq, ends)),
        "classifier": (clf_flags, clf_arcs, clf_at, r["classifier_only_route_continuity_pct"]),
        "hmm": (hmm_flags, hmm_arcs, hmm_at, r["pre_repair_route_continuity_pct"]),
        "repair": (hmm_flags, repaired, hmm_at_repair, r["route_continuity_pct"]),
    }
    stages: dict[str, dict] = {}
    for name, (flags, arcs, at, cont) in blocks.items():
        st = stage_block(STAGE_LABELS[name], flags, shown)
        st["continuity_pct"] = round(float(cont), 4)
        st["route"] = route_block(arcs)
        st["at"] = [int(at[i]) for i in shown]
        stages[name] = st
    stages["repair"]["n_gaps_repaired"] = int(r["n_gaps_repaired"])
    stages["repair"]["n_gaps_unrepairable"] = int(r["n_gaps_unrepairable"])
    pick_hmm = np.array([[int(ids[o, r_]) for r_ in range(K)].index(hmm_seq[o]) for o in range(n_obs)])
    source = {
        "raw_files_sha256": {ext: sha256_file(raw_file(root, tid, ext)) for ext in RAW_EXTENSIONS},
        "n_nodes": int(len(nodes_df)),
        "n_arcs": int(len(ends)),
        "candidates": "results/test_features.csv (the saved candidate table), checked against candidate_gen on the raw files",
    }
    return {"stages": stages, "nodes": nodes, "geo": {"ends": ends, "coords": coords, "nodes": nodes, "pick_hmm": pick_hmm}, "checks": checks, "source": source, "clf_pick": clf_pick}


def build_story_trip(tid: str, trip: pd.DataFrame, hv: dict, da: dict, root: Path | None) -> dict:
    """One story document. With `root` (raw files) the level is "full" and every HMM-derived number is re-run and verified; without it
    only the nearest-road and classifier stages can be built ("points")."""
    parsed = parse_folium((MAPS / f"trip_{tid}_map.html").read_text(encoding="utf-8"))
    shown = [g[2] for g in parsed["gps"]]
    n_obs = int(trip["obs_idx"].max()) + 1
    if n_obs != int(hv["n_timesteps"]) or shown[-1] >= n_obs:
        raise Discrepancy(f"{tid}: test_features.csv has {n_obs} observations, CSV says {hv['n_timesteps']}")
    mats = {c: cand_matrix(trip, c) for c in ["candidate_arc_id", "prob", "perp_dist", "label_y", "arc_length", "dist_to_start", "dist_to_end"]}
    twin_sig = twin_of_route_signature(mats)
    stages, picks, checks = points_stages(tid, mats, hv, shown, twin_sig)
    out: dict = {
        "schema_version": SCHEMA_VERSION,
        "id": tid,
        "level": "points",
        "n_total": n_obs,
        "n_shown": len(shown),
        "step": shown[1] - shown[0] if len(shown) > 1 else 1,
        "stage_order": ["nearest", "classifier"],
        "codes": {"ok": 0, "wrong": 1, "wrong_reverse_twin": 2},
        "scoring": SCORING,
    }
    geo = None
    if root is not None:
        full = build_full_stages(tid, trip, mats, parsed, hv, da, root, shown)
        stages = full["stages"]
        geo = full["geo"]
        checks += full["checks"]
        out["level"] = "full"
        out["stage_order"] = ["nearest", "classifier", "hmm", "repair"]
        out["source"] = full["source"]
    insp = inspector_block(mats, twin_sig, picks["clf_pick"], shown, geo)
    if geo is not None:
        out["nodes"] = {"lat": geo["nodes"].lat, "lon": geo["nodes"].lon}
    out["stages"] = stages
    out["inspector"] = insp
    out["verification"] = checks
    return out


@functools.cache
def _scored_features() -> pd.DataFrame:
    return score_test_features()


def inputs() -> tuple[dict, dict, pd.DataFrame]:
    """Saved per-trip numbers (hmm_vs_classifier_studenttest.csv, direction_error_analysis.csv) and the scored candidate table (read only)."""
    hv = {r["trip_id"]: r for r in read_csv("hmm_vs_classifier_studenttest.csv")}
    da = {r["trip_id"]: r for r in read_csv("direction_error_analysis.csv") if r["partition"] == "student_test"}
    return hv, da, _scored_features()


def check_mean(docs: list[dict]) -> None:
    mean = float(np.mean([d["stages"]["classifier"]["accuracy"] for d in docs]))
    if abs(mean * 100 - 86.3226) > 5e-4:
        raise Discrepancy(f"mean classifier accuracy over the ten trips {mean * 100:.4f} != 86.3226 (README 86.3)")
    hmm = [d["stages"]["hmm"]["accuracy"] for d in docs if "hmm" in d["stages"]]
    if len(hmm) == len(docs) and abs(float(np.mean(hmm)) * 100 - 88.8586) > 5e-4:
        raise Discrepancy(f"mean HMM accuracy over the ten trips {float(np.mean(hmm)) * 100:.4f} != 88.8586 (README 88.9)")


def build_all(root: Path) -> dict[str, str]:
    """Maintainer build: re-runs the pipeline on the raw files for every trip. {relative path: text}."""
    hv, da, te = inputs()
    files: dict[str, str] = {}
    docs: list[dict] = []
    for tid in sorted(hv):
        print(f"  {tid} ...", flush=True)
        trip = te[te["trip_id"] == tid].reset_index(drop=True)
        doc = build_story_trip(tid, trip, hv[tid], da[tid], root)
        text = dumps(doc)
        if len(text.encode()) > MAX_STORY_BYTES:
            raise Discrepancy(f"story/{tid}.json is {len(text.encode())} bytes, over {MAX_STORY_BYTES}")
        files[f"story/{tid}.json"] = text
        docs.append(doc)
    check_mean(docs)
    return files


# --------------------------------------------------------------------------------------
# Verification of the committed files (no raw data: this is what CI runs)
# --------------------------------------------------------------------------------------
def verify_published(story_dir: Path) -> list[str]:
    """Problems found in the committed story files (empty list = all good). Needs only the repository."""
    hv, da, te = inputs()
    problems: list[str] = []
    paths = sorted(story_dir.glob("*.json"))
    if [p.stem for p in paths] != sorted(hv):
        return [f"story files {[p.stem for p in paths]} are not exactly the ten student-test trips"]
    docs: list[dict] = []
    for p in paths:
        tid = p.stem
        d = json.loads(p.read_text(encoding="utf-8"))
        docs.append(d)
        trip = te[te["trip_id"] == tid].reset_index(drop=True)
        parsed = parse_folium((MAPS / f"trip_{tid}_map.html").read_text(encoding="utf-8"))
        shown = [g[2] for g in parsed["gps"]]
        mats = {c: cand_matrix(trip, c) for c in ["candidate_arc_id", "prob", "perp_dist", "label_y", "arc_length", "dist_to_start", "dist_to_end"]}
        twin_sig = twin_of_route_signature(mats)
        stages, picks, _ = points_stages(tid, mats, hv[tid], shown, twin_sig)

        found: list[str] = []
        bad = found.append

        if d.get("schema_version") != SCHEMA_VERSION or d.get("id") != tid:
            bad("schema_version or id")
        if d["n_total"] != len(trip) // K or d["n_shown"] != len(shown):
            bad("n_total or n_shown")
        want_order = ["nearest", "classifier", "hmm", "repair"] if d["level"] == "full" else ["nearest", "classifier"]
        if d["level"] not in ("full", "points") or d["stage_order"] != want_order or list(d["stages"]) != want_order:
            bad("level and stages do not match")
            problems += [f"{tid}: {x}" for x in found]
            continue
        # nearest and classifier stages and the inspector are recomputed from the saved candidates and the committed model
        for name in ("nearest", "classifier"):
            got, want = d["stages"][name], stages[name]
            for key in ("label", "n_correct", "accuracy", "n_wrong", "n_wrong_reverse_twin", "n_wrong_runs", "longest_wrong_run", "code", "running_correct"):
                if got[key] != want[key]:
                    bad(f"stage {name}: {key} differs from the recomputed value")
        insp = inspector_block(mats, twin_sig, picks["clf_pick"], shown, None)
        if d["inspector"]["fixes"] != insp["fixes"]:
            bad("inspector fixes")
        for got, want in zip(d["inspector"]["cands"], insp["cands"], strict=False):
            for key, value in want.items():
                if got.get(key) != value:
                    bad(f"inspector: {key} differs from the recomputed value")
                    break
        if d["level"] == "full":
            found += verify_full(d, hv[tid], da[tid], shown)
        if not d.get("verification") or not all(c["ok"] for c in d["verification"]):
            bad("verification log is empty or has a failed check")
        problems += [f"{tid}: {x}" for x in found]
    try:
        check_mean(docs)
    except Discrepancy as e:
        problems.append(str(e))
    return problems


def verify_full(d: dict, hv: dict, da: dict, shown: list[int]) -> list[str]:
    """Checks of the HMM and repair stages of a published "full" file against the saved CSVs and against itself."""
    p: list[str] = []
    tid = d["id"]
    hmm, rep, clf, near = d["stages"]["hmm"], d["stages"]["repair"], d["stages"]["classifier"], d["stages"]["nearest"]

    def close(a: float, b: float, what: str, tol: float = 5e-5) -> None:
        if abs(a - b) > tol:
            p.append(f"{what}: {a} != saved {b}")

    close(hmm["accuracy"], float(hv["hmm_pointwise_acc"]), "HMM accuracy", 5e-7)
    close(rep["accuracy"], float(hv["hmm_pointwise_acc"]), "accuracy after repair", 5e-7)
    close(hmm["continuity_pct"], float(hv["pre_repair_hmm_continuity_pct"]), "continuity before repair")
    close(rep["continuity_pct"], float(hv["hmm_continuity_pct"]), "continuity after repair")
    close(clf["continuity_pct"], float(hv["classifier_only_continuity_pct"]), "classifier-only continuity")
    close(rep["n_gaps_repaired"], int(hv["n_gaps_repaired"]), "gaps repaired", 0)
    close(rep["n_gaps_unrepairable"], int(hv["n_gaps_unrepairable"]), "gaps unrepairable", 0)
    close(hmm["n_wrong"], int(da["wrong_points"]), "wrong points", 0)
    close(hmm["n_wrong_reverse_twin"] / max(1, hmm["n_wrong"]), float(da["wrong_that_are_reverse_twin"]), "reverse-twin share")
    close(hmm["n_wrong_runs"], int(da["wrong_runs"]), "wrong runs", 0)
    close(hmm["longest_wrong_run"], int(da["longest_wrong_run"]), "longest wrong run", 0)
    if not (hmm["code"] == rep["code"] and hmm["running_correct"] == rep["running_correct"] and hmm["n_correct"] == rep["n_correct"]):
        p.append("hmm and repair stages disagree about the per-fix result (repair never changes it)")
    n_nodes = len(d["nodes"]["lat"])
    if n_nodes != len(d["nodes"]["lon"]):
        p.append("node table lat/lon lengths differ")
    for name, st in d["stages"].items():
        arcs = st["route"]["arcs"]
        if len(arcs) != 2 * st["route"]["n_arcs"] or not all(0 <= i < n_nodes for i in arcs):
            p.append(f"stage {name}: route arcs malformed")
        if len(st["at"]) != len(shown) or any(not 0 <= x < st["route"]["n_arcs"] for x in st["at"]) or any(b < a for a, b in zip(st["at"], st["at"][1:], strict=False)):
            p.append(f"stage {name}: 'at' malformed")
    pairs = list(zip(rep["route"]["arcs"][0::2], rep["route"]["arcs"][1::2], strict=True))
    ok = sum(1 for x, y in zip(pairs, pairs[1:], strict=False) if x == y or x[1] == y[0])
    close(100 * ok / (len(pairs) - 1), rep["continuity_pct"], "continuity recomputed from the published repaired route", 5e-5)
    # the arc the HMM chose at an inspected fix is the arc the stage route is at for that fix
    pos = {idx: i for i, idx in enumerate(shown)}
    arcs = hmm["route"]["arcs"]
    for fix, c in zip(d["inspector"]["fixes"], d["inspector"]["cands"], strict=True):
        k = hmm["at"][pos[fix]]
        if (arcs[2 * k], arcs[2 * k + 1]) != (c["u"][c["pick_hmm"]], c["v"][c["pick_hmm"]]):
            p.append(f"inspector pick_hmm at fix {fix} is not the stage arc")
        if (hmm["code"][pos[fix]] == 0) != bool(c["on_route"][c["pick_hmm"]]):
            p.append(f"inspector pick_hmm at fix {fix}: on_route disagrees with the stage code")
    if near["n_correct"] > clf["n_correct"]:
        p.append("nearest road is better than the classifier")
    if set(d.get("source", {}).get("raw_files_sha256", {})) != set(RAW_EXTENSIONS):
        p.append(f"{tid}: source.raw_files_sha256 missing")
    return p


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Build (maintainer, needs PATHSNAP_STUDENT_DIR) or verify (--check) the story data.")
    ap.add_argument("--check", action="store_true", help="do not write; exit 1 if the committed files are inconsistent (with PATHSNAP_STUDENT_DIR: if they differ from a fresh build)")
    args = ap.parse_args(argv)
    out = OUT  # fixed location inside the repository: no user-supplied path reaches the file system
    story_dir = out / "story"
    try:
        hv_ids = sorted(r["trip_id"] for r in read_csv("hmm_vs_classifier_studenttest.csv"))
        root = student_dir_from_env(hv_ids)
        if root is None:
            if not args.check:
                print(f"DISCREPANCY: writing story files needs the raw course files: set {STUDENT_DIR_ENV} to the student_test folder (maintainer step). Use --check to verify the committed files.", file=sys.stderr)
                return 2
            problems = verify_published(story_dir)
            for x in problems:
                print(f"PROBLEM: {x}")
            print("committed story files verified (no raw data)" if not problems else f"{len(problems)} problems")
            return 1 if problems else 0
        files = build_all(root)
    except Discrepancy as e:
        print(f"DISCREPANCY: {e}", file=sys.stderr)
        return 2
    if args.check:
        disk = {p.relative_to(out).as_posix() for p in story_dir.glob("*.json")}
        bad = sorted(set(files) ^ disk) + [rel for rel, text in files.items() if (out / rel).exists() and (out / rel).read_text(encoding="utf-8") != text]
        print("up to date" if not bad else f"out of date: {bad}")
        return 1 if bad else 0
    for rel, text in files.items():
        p = out / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
    print(f"wrote {len(files)} files, {sum(len(t.encode()) for t in files.values()):,} bytes to {story_dir}")
    for rel, text in sorted(files.items()):
        print(f"  {rel:24s} {len(text.encode()):>9,}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
