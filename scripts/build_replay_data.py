"""
Builds the REPLAY data for the public PathSnap demo from files already committed in this repository.

    python scripts/build_replay_data.py                 # writes web/api/data/
    python scripts/build_replay_data.py --check         # rebuild in memory, fail if web/api/data differs

Standard library only (re, json, csv, hashlib, pathlib). Deterministic: the same inputs give byte-identical output.
The raw course dataset is NOT needed and is never read.

Inputs
  results/maps/trip_<id>_map.html            Folium export: road network, reference route, PathSnap route, GPS sample
  results/maps/eda_train_trip_<id>_map.html  Folium export for one TRAINING trip (no PathSnap route layer)
  results/hmm_vs_classifier_studenttest.csv  per-trip accuracy and continuity (student-test)
  results/direction_error_analysis.csv       per-trip direction diagnostics (student-test and evaluator)
  results/evaluator_predemo_run.json         evaluator dry run through the API (latency, legacy continuity)
  results/test_features.csv                  candidate features of the 10 student-test trips (obs index, time, label)
  results/five_model_comparison.csv          five model families: CV and student-test scores (-> models.json)
  results/tuned_vs_untuned.csv               HistGradientBoosting before and after Optuna (-> models.json)
  results/hmm_param_sweep.csv                4 x 5 grid of HMM sigma and beta (-> models.json)

How the Folium export is read (see visualisations/folium_map.py, which wrote it)
  grey  #999999  ONE multi-segment polyline: road-network arcs, [[lat,lon],[lat,lon]] per arc. Capped at 4000 arcs,
                 randomly sampled (seed 42) when more arcs touch the padded GPS box, so it is a SAMPLE, not the full network.
  green #2ca02c  ONE polyline: reference route, flat u,v,u,v,... coordinates of consecutive route arcs.
  red   #d62728  ONE polyline, same layout: PathSnap route = HMM/Viterbi output with connectivity-repair bridge arcs
                 (generate_production_artifacts.py passes repaired_route_arc_ids).
  blue  #1f77b4  circle markers: raw GPS points, every `step`-th observation (step = max(1, n // 500)), tooltip "Obs #i, Time, Speed".
The Folium export does not colour points as right or wrong, and it holds no per-observation prediction, so a per-point
"correct" flag cannot be derived. Nothing is guessed: the field is left out (see docs/07-replay-data.md).
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RESULTS = ROOT / "results"
MAPS = RESULTS / "maps"
OUT = ROOT / "web" / "api" / "data"

SCHEMA_VERSION = 1
NETWORK_COLOR, TRUTH_COLOR, PRED_COLOR = "#999999", "#2ca02c", "#d62728"
NETWORK_ARC_CAP = 4000  # visualisations/folium_map.py: max_arcs
GPS_MARKER_CAP = 500  # visualisations/folium_map.py: max_markers
NETWORK_MARGIN_DEG = 0.0015  # keep network arcs with an endpoint within this margin of the trip bounding box (same pad as the map)
MAX_TRIP_BYTES = 600_000
MAX_TOTAL_BYTES = 5_000_000

_POLY = re.compile(r"L\.polyline\(\s*(\[.*?\]),\s*\{(.*?)\}\s*\)", re.S)
_MARKER = re.compile(r"L\.circleMarker\(\s*\[\s*([-\d.eE+]+)\s*,\s*([-\d.eE+]+)\s*\]")
_TIP = re.compile(r"Obs #(\d+)<br>Time:\s*([-\d.eE+]+)s<br>Speed:\s*([-\d.eE+]+)\s*m/s")
_COLOR = re.compile(r'"color":\s*"(#[0-9a-fA-F]{6})"')


class Discrepancy(Exception):
    """Raised when saved results disagree with each other or with the README. Never papered over."""


# --------------------------------------------------------------------------------------
# Parsing
# --------------------------------------------------------------------------------------
def parse_folium(html: str) -> dict:
    layers: dict[str, list] = {}
    for coords_txt, opts in _POLY.findall(html):
        m = _COLOR.search(opts)
        if not m:
            continue
        color = m.group(1).lower()
        if color in layers:
            raise Discrepancy(f"two polylines with colour {color}; layer meaning would be ambiguous")
        layers[color] = json.loads(coords_txt)
    markers = [(float(a), float(b)) for a, b in _MARKER.findall(html)]
    tips = _TIP.findall(html)
    if len(markers) != len(tips):
        raise Discrepancy("GPS marker / tooltip count mismatch")
    return {
        "network": layers.get(NETWORK_COLOR),
        "truth_flat": layers.get(TRUTH_COLOR),
        "pred_flat": layers.get(PRED_COLOR),
        "gps": [(lat, lon, int(i), float(t), float(s)) for (lat, lon), (i, t, s) in zip(markers, tips, strict=True)],
    }


def pair_up(flat: list) -> list[tuple[tuple, tuple]]:
    """Folium route layers hold u,v,u,v,... for consecutive arcs: turn them into (u, v) arcs."""
    if len(flat) % 2:
        raise Discrepancy("odd number of points in a route polyline")
    return [(tuple(flat[i]), tuple(flat[i + 1])) for i in range(0, len(flat), 2)]


def read_csv(name: str) -> list[dict]:
    with open(RESULTS / name, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def read_test_features() -> dict[str, dict]:
    """Per trip: n_points, per-observation timestamp, whether a true-route arc is among the 10 candidates, and
    whether the nearest candidate (rank 0) is on the true route. Only the columns needed are kept."""
    per_trip: dict[str, dict] = {}
    with open(RESULTS / "test_features.csv", newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            t = per_trip.setdefault(row["trip_id"], {"t": {}, "hit": {}, "near": {}})
            i = int(row["obs_idx"])
            t["t"][i] = float(row["timestamp"])
            y = int(row["label_y"])
            t["hit"][i] = t["hit"].get(i, 0) | y
            if int(row["candidate_rank"]) == 0:
                t["near"][i] = y
    for t in per_trip.values():
        n = len(t["t"])
        if sorted(t["t"]) != list(range(n)):
            raise Discrepancy("test_features.csv observation indices are not 0..n-1")
        t["n"] = n
    return per_trip


# --------------------------------------------------------------------------------------
# Geometry helpers
# --------------------------------------------------------------------------------------
def r6(x: float) -> float:
    return round(x, 6)


class NodeTable:
    """Deduplicates coordinates (rounded to 6 decimals) into node indices, in first-seen order."""

    def __init__(self) -> None:
        self.index: dict[tuple[float, float], int] = {}
        self.lat: list[float] = []
        self.lon: list[float] = []

    def add(self, pt) -> int:
        key = (r6(pt[0]), r6(pt[1]))
        i = self.index.get(key)
        if i is None:
            i = self.index[key] = len(self.lat)
            self.lat.append(key[0])
            self.lon.append(key[1])
        return i


def continuity_pct(arcs: list[tuple[int, int]]) -> float:
    """hmm_viterbi.viterbi.route_continuity_pct on node indices: share of consecutive arcs with v_a == u_b."""
    if len(arcs) < 2:
        return 100.0
    ok = sum(1 for a, b in zip(arcs[:-1], arcs[1:]) if a == b or a[1] == b[0])
    return 100.0 * ok / (len(arcs) - 1)


def flat_pairs(arcs: list[tuple[int, int]]) -> list[int]:
    return [x for a in arcs for x in a]


def fnum(x: str) -> float | None:
    return None if x in ("", "nan", "NaN") else float(x)


# --------------------------------------------------------------------------------------
# One trip
# --------------------------------------------------------------------------------------
def build_trip(trip_id: str, partition: str, html_path: Path, hv: dict | None, da: dict | None, tf: dict | None, checks: list) -> dict:
    parsed = parse_folium(html_path.read_text(encoding="utf-8"))
    src_rel = html_path.relative_to(ROOT).as_posix()
    if parsed["network"] is None or parsed["truth_flat"] is None:
        raise Discrepancy(f"{src_rel}: network or reference layer missing")
    has_pred = parsed["pred_flat"] is not None
    if has_pred != (partition == "student_test"):
        raise Discrepancy(f"{src_rel}: prediction layer presence does not match partition {partition}")

    nodes = NodeTable()
    truth = [(nodes.add(u), nodes.add(v)) for u, v in pair_up(parsed["truth_flat"])]
    pred = [(nodes.add(u), nodes.add(v)) for u, v in pair_up(parsed["pred_flat"])] if has_pred else []
    net_raw = [(tuple(a), tuple(b)) for a, b in parsed["network"]]

    gps = parsed["gps"]
    idx = [g[2] for g in gps]
    if idx != sorted(set(idx)) or idx[0] != 0:
        raise Discrepancy(f"{src_rel}: GPS observation indices are not strictly increasing from 0")
    step = idx[1] - idx[0] if len(idx) > 1 else 1
    if any(b - a != step for a, b in zip(idx[:-1], idx[1:])):
        raise Discrepancy(f"{src_rel}: GPS sample stride is not constant")

    # n_points: from the CSV when it exists. For the training trip there is no CSV: take it from the stride, which pins it
    # down only when step == 1; otherwise keep the (at most `step`) values that are consistent with the cap rule.
    if hv is not None:
        possible = [int(hv["n_timesteps"])]
    else:
        possible = list(range(idx[-1] + 1, idx[-1] + step + 1))
    possible = [n for n in possible if max(1, n // GPS_MARKER_CAP) == step and math.ceil(n / step) == len(gps)]
    if not possible:
        raise Discrepancy(f"{src_rel}: GPS sample ({len(gps)} markers, stride {step}) is not what folium_map.py produces")
    n_points = possible[0] if len(possible) == 1 else None
    checks.append({"check": f"{trip_id}: GPS sample = every {step}-th observation, as the folium_map.py cap rule predicts", "ok": True})

    # Clip the network to the trip's own extent plus a margin, then deduplicate arcs.
    lats = [g[0] for g in gps] + nodes.lat
    lons = [g[1] for g in gps] + nodes.lon
    bb = (min(lats), min(lons), max(lats), max(lons))
    m = NETWORK_MARGIN_DEG

    def inside(p) -> bool:
        return bb[0] - m <= p[0] <= bb[2] + m and bb[1] - m <= p[1] <= bb[3] + m

    net_clipped = [(a, b) for a, b in net_raw if inside(a) or inside(b)]
    net = sorted({(nodes.add(a), nodes.add(b)) for a, b in net_clipped})

    # Final bounding box over everything that is drawn.
    all_lat = [g[0] for g in gps] + nodes.lat
    all_lon = [g[1] for g in gps] + nodes.lon
    bbox = [min(all_lat), min(all_lon), max(all_lat), max(all_lon)]

    # Per-arc class of the PathSnap route against the reference route, from geometry (see SCHEMA.md).
    arc_class: list[int] = []
    if has_pred:
        truth_set = set(truth)
        truth_rev = {(v, u) for u, v in truth}
        arc_class = [0 if a in truth_set else (1 if a in truth_rev else 2) for a in pred]

    trip: dict = {
        "schema_version": SCHEMA_VERSION,
        "id": trip_id,
        "partition": partition,
        "counts_towards_accuracy_claims": partition == "student_test",
        "source": src_rel,
        "bbox": [r6(x) for x in bbox],
        "nodes": {"lat": nodes.lat, "lon": nodes.lon},
        "network": {
            "arcs": flat_pairs(net),
            "n_arcs": len(net),
            "sampled": len(net_raw) >= NETWORK_ARC_CAP,
            "source_n_arcs": len(net_raw),
        },
        "truth": {"arcs": flat_pairs(truth), "n_arcs": len(truth)},
    }
    gps_block: dict = {
        "n_total": n_points,
        "n_total_range": None if n_points is not None else [possible[0], possible[-1]],
        "n_shown": len(gps),
        "step": step,
        "idx": idx,
        "lat": [r6(g[0]) for g in gps],
        "lon": [r6(g[1]) for g in gps],
        "t": [g[3] for g in gps],
        "speed_mps": [g[4] for g in gps],
    }
    if tf is not None:
        tf_t = [tf["t"][i] for i in idx]
        if any(abs(a - b) > 0.051 for a, b in zip(tf_t, gps_block["t"])):
            raise Discrepancy(f"{trip_id}: GPS timestamps in the map disagree with results/test_features.csv")
        checks.append({"check": f"{trip_id}: {len(idx)} map timestamps equal results/test_features.csv", "ok": True})
        gps_block["true_road_in_top10"] = [tf["hit"][i] for i in idx]
        gps_block["nearest_candidate_on_route"] = [tf["near"][i] for i in idx]
    if n_points is not None:
        del gps_block["n_total_range"]
    else:
        del gps_block["n_total"]
    trip["gps"] = gps_block

    if has_pred:
        assert hv is not None and da is not None and n_points is not None
        trip["pred"] = {"arcs": flat_pairs(pred), "n_arcs": len(pred), "arc_class": arc_class}
        metrics = metrics_for(trip_id, hv, da, n_points)
        # Verify the route polyline against the saved continuity figures. This is what proves the red layer is the repaired route.
        cont = continuity_pct(pred)
        csv_cont = float(hv["hmm_continuity_pct"])
        if abs(cont - csv_cont) > 1e-6:
            raise Discrepancy(f"{trip_id}: continuity recomputed from the map polyline {cont} != CSV {csv_cont}")
        gaps_left = sum(1 for a, b in zip(pred[:-1], pred[1:]) if not (a == b or a[1] == b[0]))
        if gaps_left != int(hv["n_gaps_unrepairable"]):
            raise Discrepancy(f"{trip_id}: {gaps_left} broken joins in the map route != n_gaps_unrepairable {hv['n_gaps_unrepairable']}")
        checks.append({"check": f"{trip_id}: route continuity recomputed from the map polyline = CSV ({csv_cont:.4f}%), broken joins = n_gaps_unrepairable ({gaps_left})", "ok": True})
        # Candidate-ceiling check against the diagnostics CSV.
        if tf is not None:
            ntc = sum(1 for i in range(n_points) if not tf["hit"][i]) / n_points
            if abs(ntc - float(da["no_true_candidate_share"])) > 5.1e-5:
                raise Discrepancy(f"{trip_id}: no_true_candidate_share {ntc} != CSV {da['no_true_candidate_share']}")
            checks.append({"check": f"{trip_id}: share of points with no true road among the 10 candidates recomputed from test_features.csv = CSV ({ntc:.4f})", "ok": True})
            if tf["n"] != n_points:
                raise Discrepancy(f"{trip_id}: test_features.csv has {tf['n']} points, CSV says {n_points}")
        trip["metrics"] = metrics
    else:
        trip["metrics"] = {}
    trip["has_prediction"] = has_pred
    return trip


def metrics_for(trip_id: str, hv: dict, da: dict, n_points: int) -> dict:
    acc = float(hv["hmm_pointwise_acc"])
    wrong = int(da["wrong_points"])
    if int(da["n_points"]) != n_points:
        raise Discrepancy(f"{trip_id}: n_points differs between the two CSVs")
    if abs(float(da["strict_top1"]) - acc) > 5.1e-5:
        raise Discrepancy(f"{trip_id}: strict_top1 {da['strict_top1']} != hmm_pointwise_acc {acc}")
    if abs(wrong - (1 - acc) * n_points) > 0.51:
        raise Discrepancy(f"{trip_id}: wrong_points {wrong} != (1 - accuracy) * n_points")
    share = float(da["wrong_that_are_reverse_twin"])
    return {
        "n_points": n_points,
        "hmm_accuracy": acc,
        "direction_agnostic_accuracy": float(da["direction_agnostic_top1"]),
        "classifier_only_accuracy": float(hv["classifier_only_pointwise_acc"]),
        "classifier_only_continuity_pct": float(hv["classifier_only_continuity_pct"]),
        "hmm_continuity_pct_before_repair": float(hv["pre_repair_hmm_continuity_pct"]),
        "hmm_continuity_pct_after_repair": float(hv["hmm_continuity_pct"]),
        "gaps_repaired": int(hv["n_gaps_repaired"]),
        "gaps_unrepairable": int(hv["n_gaps_unrepairable"]),
        "wrong_points": wrong,
        "wrong_reverse_twin_share": share,
        "wrong_reverse_twin_points_approx": round(share * wrong),
        "no_true_candidate_share": float(da["no_true_candidate_share"]),
        "longest_wrong_run": int(da["longest_wrong_run"]),
    }


# --------------------------------------------------------------------------------------
# Summary
# --------------------------------------------------------------------------------------
def mean(xs: list[float]) -> float:
    return sum(xs) / len(xs)


README_CLAIMS = {  # README.md "Results" table and the sentence under it
    "classifier_only_accuracy_pct": 86.3,
    "hmm_accuracy_pct": 88.9,
    "hmm_plus_repair_accuracy_pct": 88.9,
    "classifier_only_continuity_pct": 76.8,
    "hmm_continuity_pct_before_repair": 90.4,
    "hmm_plus_repair_continuity_pct": 99.0,
    "reverse_twin_share_of_wrong_points_pct_about": 40.0,
}


def build_summary(hv_rows: list[dict], da_rows: list[dict], ev_json: list[dict], trips_written: dict[str, dict], checks: list) -> dict:
    da_student = [r for r in da_rows if r["partition"] == "student_test"]
    da_eval = [r for r in da_rows if r["partition"] == "evaluator_test"]
    if len(hv_rows) != 10 or len(da_student) != 10:
        raise Discrepancy("expected 10 student-test trips")

    clf = mean([float(r["classifier_only_pointwise_acc"]) for r in hv_rows]) * 100
    hmm = mean([float(r["hmm_pointwise_acc"]) for r in hv_rows]) * 100
    clf_c = mean([float(r["classifier_only_continuity_pct"]) for r in hv_rows])
    pre_c = mean([float(r["pre_repair_hmm_continuity_pct"]) for r in hv_rows])
    post_c = mean([float(r["hmm_continuity_pct"]) for r in hv_rows])

    pts = sum(int(r["n_points"]) for r in da_student)
    wrong = sum(int(r["wrong_points"]) for r in da_student)
    twin = sum(round(float(r["wrong_that_are_reverse_twin"]) * int(r["wrong_points"])) for r in da_student)
    pooled_share = twin / wrong
    mean_share = mean([float(r["wrong_that_are_reverse_twin"]) for r in da_student])
    agn = mean([float(r["direction_agnostic_top1"]) for r in da_student]) * 100

    got = {
        "classifier_only_accuracy_pct": clf,
        "hmm_accuracy_pct": hmm,
        "hmm_plus_repair_accuracy_pct": hmm,  # repair never changes the per-point assignment (hmm_viterbi/viterbi.py)
        "classifier_only_continuity_pct": clf_c,
        "hmm_continuity_pct_before_repair": pre_c,
        "hmm_plus_repair_continuity_pct": post_c,
        "reverse_twin_share_of_wrong_points_pct_about": pooled_share * 100,
    }
    for k, claim in README_CLAIMS.items():
        tol = 2.0 if k.endswith("_about") else 0.05  # "about 40%": accept 38 to 42
        ok = abs(got[k] - claim) <= tol
        checks.append({"check": f"README headline {k}: README {claim} vs recomputed {got[k]:.4f}", "ok": ok})
        if not ok:
            raise Discrepancy(f"README headline {k}: README says {claim}, saved results give {got[k]:.4f}")
    if (wrong, pts) != (2393, 19160):
        raise Discrepancy(f"docs/06 says 2,393 of 19,160 points wrong; saved results give {wrong} of {pts}")
    checks.append({"check": "docs/06-methodology-audit.md: 2,393 of 19,160 student-test points are wrong", "ok": True})

    hv_by_id = {r["trip_id"]: r for r in hv_rows}
    ev_by_id = {r["trip_id"]: r for r in ev_json}
    table = []
    for r in da_student + da_eval:
        tid = r["trip_id"]
        row = {
            "id": tid,
            "partition": "student_test" if r["partition"] == "student_test" else "evaluator",
            "has_geometry": tid in trips_written,
            "n_points": int(r["n_points"]),
            "hmm_accuracy": float(r["strict_top1"]),
            "direction_agnostic_accuracy": float(r["direction_agnostic_top1"]),
            "wrong_points": int(r["wrong_points"]),
            "wrong_reverse_twin_share": float(r["wrong_that_are_reverse_twin"]),
        }
        if tid in hv_by_id and r["partition"] == "student_test":
            h = hv_by_id[tid]
            row.update(
                classifier_only_accuracy=float(h["classifier_only_pointwise_acc"]),
                classifier_only_continuity_pct=float(h["classifier_only_continuity_pct"]),
                hmm_continuity_pct_before_repair=float(h["pre_repair_hmm_continuity_pct"]),
                hmm_continuity_pct_after_repair=float(h["hmm_continuity_pct"]),
                gaps_repaired=int(h["n_gaps_repaired"]),
                gaps_unrepairable=int(h["n_gaps_unrepairable"]),
            )
        else:
            e = ev_by_id[tid]
            if abs(e["metrics"]["top1_accuracy"] - float(r["strict_top1"])) > 5.1e-5:
                raise Discrepancy(f"evaluator trip {tid}: predemo JSON accuracy != direction_error_analysis.csv")
            row.update(
                latency_ms=e["metrics"]["inference_latency_ms"],
                legacy_undirected_continuity_pct=e["metrics"]["route_continuity"],
            )
        table.append(row)

    ev_acc = [float(r["strict_top1"]) for r in da_eval]
    ev_lat = [e["metrics"]["inference_latency_ms"] for e in ev_json]
    ev_cont = [e["metrics"]["route_continuity"] for e in ev_json]
    ev_claim = (86.3, 99.1, 62.4, 95.2)
    ev_got = (mean(ev_acc) * 100, mean(ev_cont), min(ev_acc) * 100, max(ev_acc) * 100)
    for name, c, g in zip(("mean accuracy", "mean legacy continuity", "min accuracy", "max accuracy"), ev_claim, ev_got):
        ok = abs(c - g) <= 0.05
        checks.append({"check": f"docs/results/headline-numbers.md evaluator dry run {name}: {c} vs {g:.4f}", "ok": ok})
        if not ok:
            raise Discrepancy(f"evaluator dry run {name}: documented {c}, saved results give {g:.4f}")

    def rd(x: float, d: int = 4) -> float:
        return round(x, d)

    return {
        "schema_version": SCHEMA_VERSION,
        "student_test": {
            "n_trips": 10,
            "n_points": pts,
            "note": "Held out from training but used to choose the HMM sigma and beta, so this is a development result, not a blind test.",
            "mean_of_trips_pct": {
                "classifier_only_accuracy": rd(clf),
                "hmm_accuracy": rd(hmm),
                "hmm_plus_repair_accuracy": rd(hmm),
                "direction_agnostic_accuracy": rd(agn),
                "classifier_only_continuity": rd(clf_c),
                "hmm_continuity_before_repair": rd(pre_c),
                "hmm_continuity_after_repair": rd(post_c),
            },
            "pooled_over_points": {
                "wrong_points": wrong,
                "points": pts,
                "pooled_hmm_accuracy_pct": rd(100 * (1 - wrong / pts)),
            },
            "direction_errors": {
                "wrong_points": wrong,
                "wrong_on_reverse_direction_twin_approx": twin,
                "pooled_share_of_wrong_points_on_twin": rd(pooled_share),
                "mean_of_per_trip_shares": rd(mean_share),
                "trips_where_hmm_beat_classifier": sum(1 for h in hv_rows if float(h["hmm_pointwise_acc"]) > float(h["classifier_only_pointwise_acc"])),
            },
            "repair": {
                "gaps_repaired": sum(int(h["n_gaps_repaired"]) for h in hv_rows),
                "gaps_unrepairable": sum(int(h["n_gaps_unrepairable"]) for h in hv_rows),
            },
        },
        "evaluator_dry_run": {
            "n_trips": len(da_eval),
            "note": "Scores and error diagnostics for these trips were looked at in a dry run, so they are not a blind test. No geometry is available in the repository for them.",
            "mean_hmm_accuracy_pct": rd(ev_got[0]),
            "min_hmm_accuracy_pct": rd(ev_got[2]),
            "max_hmm_accuracy_pct": rd(ev_got[3]),
            "mean_legacy_undirected_continuity_pct": rd(ev_got[1]),
            "legacy_continuity_note": "Measured with the older, looser shares-any-node rule; not comparable with the strict 99.0%.",
            "mean_latency_ms": rd(mean(ev_lat), 2),
        },
        "readme_claims_checked": README_CLAIMS,
        "trips": table,
        "verification": checks,
    }


# --------------------------------------------------------------------------------------
# Models (five-model comparison, tuning, HMM settings grid)
# --------------------------------------------------------------------------------------
EXPECTED_FAMILIES = {
    "Logistic Regression": "Linear & Probabilistic",
    "Distance-Weighted k-NN": "Instance-based",
    "Random Forest": "Ensemble (Bagging)",
    "Histogram Gradient Boosting": "Boosting",
    "Multi-Layer Perceptron (MLP)": "Neural Network",
}


def pct_str(text: str) -> float:
    """'84.88%' -> 0.8488 (a fraction, per the SCHEMA.md naming rule)."""
    if not text.endswith("%"):
        raise Discrepancy(f"expected a percentage string, got {text!r}")
    return round(float(text[:-1]) / 100, 6)


def build_models(summary: dict, checks: list) -> dict:
    """The five-model comparison, the tuning pair and the HMM sigma/beta grid, from saved result files.

    Which numbers are which (model_training/train_5_models.py wrote the CSV):
      cv_*                   trip-grouped cross-validation on the 80 training trips (this is where the models were compared)
      student_test_*         each fitted model scored on the 10 student-test trips (held out from training; HMM settings were chosen there)
      route_continuity_pct   mean continuity of the HMM + Viterbi + repair route when that model supplies the probabilities
    """
    rows = read_csv("five_model_comparison.csv")
    if [r["Model"] for r in rows] != list(EXPECTED_FAMILIES):
        raise Discrepancy(f"five_model_comparison.csv lists {[r['Model'] for r in rows]}, expected {list(EXPECTED_FAMILIES)}")
    models = []
    for r in rows:
        if r["Algorithm Family"] != EXPECTED_FAMILIES[r["Model"]]:
            raise Discrepancy(f"{r['Model']}: unexpected family {r['Algorithm Family']!r}")
        models.append(
            {
                "name": r["Model"],
                "family": r["Algorithm Family"],
                "config": r["Key Configuration"],
                "cv_macro_f1": float(r["CV Macro F1"]),
                "cv_top1_accuracy": pct_str(r["Top-1 Accuracy"]),
                "cv_log_loss": float(r["Log Loss"]),
                "train_time_s": float(r["Train Time (s)"]),
                "inference_latency_ms": float(r["Inference Latency (ms)"]),
                "student_test_top1_accuracy": pct_str(r["Student-Test Top-1 Accuracy"]),
                "student_test_macro_f1": float(r["Student-Test Macro F1"]),
                "student_test_log_loss": float(r["Student-Test Log Loss"]),
                "route_continuity_pct": float(r["Route Continuity"].rstrip("%")),
            }
        )
    by = {m["name"]: m for m in models}
    best_cv = max(models, key=lambda m: m["cv_macro_f1"])
    hgb = by["Histogram Gradient Boosting"]
    mlp = by["Multi-Layer Perceptron (MLP)"]
    gap = round(best_cv["cv_macro_f1"] - hgb["cv_macro_f1"], 4)
    ratio = mlp["train_time_s"] / hgb["train_time_s"]
    f1s = [m["student_test_macro_f1"] for m in models]
    tops = [m["student_test_top1_accuracy"] for m in models]
    for name, ok in (
        ("five models: the MLP has the best CV macro F1 (docs: 'MLP champion')", best_cv["name"] == "Multi-Layer Perceptron (MLP)"),
        (f"five models: HistGradientBoosting within 0.04 macro F1 of the best (gap {gap})", gap <= 0.04),
        (f"five models: MLP trains about 19x slower than HistGB (ratio {ratio:.2f})", abs(ratio - 19.0) <= 0.5),
        ("five models: student-test Top-1 spans 80.68% to 84.88%", round(min(tops), 4) == 0.8068 and round(max(tops), 4) == 0.8488),
        ("five models: student-test macro F1 spread is 0.0367", round(max(f1s) - min(f1s), 4) == 0.0367),
        ("five models: every route continuity is 99.0 to 99.3 (repair joins gaps by construction)", all(99.0 <= m["route_continuity_pct"] < 99.3 for m in models)),
    ):
        checks.append({"check": name, "ok": ok})
        if not ok:
            raise Discrepancy(name)

    tv = {r["Variant"]: r for r in read_csv("tuned_vs_untuned.csv")}
    untuned = next((v for k, v in tv.items() if "UNTUNED" in k), None)
    tuned = next((v for k, v in tv.items() if "TUNED" in k and "UNTUNED" not in k), None)
    if untuned is None or tuned is None:
        raise Discrepancy("tuned_vs_untuned.csv: expected an UNTUNED and a TUNED row")

    def tv_row(r: dict) -> dict:
        return {
            "cv_macro_f1": float(r["CV Macro F1"]),
            "student_test_top1_accuracy": pct_str(r["Student-Test Top-1 Accuracy"]),
            "student_test_macro_f1": float(r["Student-Test Macro F1"]),
            "student_test_log_loss": float(r["Student-Test Log Loss"]),
        }

    untuned_row, tuned_row = tv_row(untuned), tv_row(tuned)
    tuning = {"model": "Histogram Gradient Boosting", "optuna_trials": 30, "untuned": untuned_row, "tuned": tuned_row}
    ok = untuned_row["student_test_top1_accuracy"] == hgb["student_test_top1_accuracy"] and untuned_row["cv_macro_f1"] == hgb["cv_macro_f1"]
    checks.append({"check": "tuned_vs_untuned.csv untuned row equals the HistGB row of five_model_comparison.csv", "ok": ok})
    if not ok:
        raise Discrepancy("untuned HistGB row differs between tuned_vs_untuned.csv and five_model_comparison.csv")

    sweep = read_csv("hmm_param_sweep.csv")
    cells = [
        {
            "sigma_m": float(r["sigma"]),
            "beta_m": float(r["beta"]),
            "accuracy": round(float(r["mean_pointwise_acc"]), 6),
            "continuity_pct_before_repair": round(float(r["mean_pre_repair_continuity"]), 4),
            "continuity_pct_after_repair": round(float(r["mean_repaired_continuity"]), 4),
            "gaps_repaired": int(r["gaps_repaired"]),
            "gaps_unrepairable": int(r["gaps_unrepairable"]),
        }
        for r in sweep
    ]
    sigmas = sorted({c["sigma_m"] for c in cells})
    betas = sorted({c["beta_m"] for c in cells})
    if len(cells) != 20 or len(sigmas) * len(betas) != 20:
        raise Discrepancy("hmm_param_sweep.csv is not a 4 x 5 grid")
    chosen = next(c for c in cells if c["sigma_m"] == 25.0 and c["beta_m"] == 50.0)
    st = summary["student_test"]
    want = (st["mean_of_trips_pct"]["hmm_accuracy"], st["mean_of_trips_pct"]["hmm_continuity_after_repair"], st["repair"]["gaps_repaired"], st["repair"]["gaps_unrepairable"])
    got = (round(chosen["accuracy"] * 100, 4), chosen["continuity_pct_after_repair"], chosen["gaps_repaired"], chosen["gaps_unrepairable"])
    ok = got == want
    checks.append({"check": f"HMM sweep cell sigma=25, beta=50 equals the headline row (accuracy, continuity, gaps): {got} vs {want}", "ok": ok})
    if not ok:
        raise Discrepancy(f"HMM sweep cell (25, 50) {got} differs from summary {want}")
    accs = [c["accuracy"] for c in cells]
    ok = round(min(accs), 3) == 0.869 and round(max(accs), 3) == 0.889
    checks.append({"check": "HMM sweep accuracy range is 86.9% to 88.9% (docs/06)", "ok": ok})
    if not ok:
        raise Discrepancy("HMM sweep accuracy range differs from docs/06")

    return {
        "schema_version": SCHEMA_VERSION,
        "note": "Every figure is copied from a saved result file. Nothing was re-run for the page.",
        "scopes": {
            "cv": "Trip-grouped cross-validation on the 80 training trips. This is where the five families were compared.",
            "student_test": "The same fitted models scored on the 10 student-test trips: held out from training, but the HMM settings were chosen on these trips, so a development result.",
            "route_continuity": "Mean continuity of the HMM, Viterbi and repair route on the 10 student-test trips when that model supplies the probabilities. Repair joins gaps by construction, so this column hardly separates the models.",
        },
        "models": models,
        "derived": {
            "best_cv_macro_f1_model": best_cv["name"],
            "histgb_gap_to_best_cv_macro_f1": gap,
            "mlp_to_histgb_train_time_ratio": round(ratio, 2),
            "student_test_top1_accuracy_range": [min(tops), max(tops)],
            "student_test_macro_f1_spread": round(max(f1s) - min(f1s), 4),
        },
        "tuning": tuning,
        "hmm_settings": {
            "sigma_m": sigmas,
            "beta_m": betas,
            "chosen": {"sigma_m": 25.0, "beta_m": 50.0},
            "cells": cells,
            "note": "Mean over the 10 student-test trips. Chosen on the same trips, so the choice is a development result; the grid is flat near the top.",
        },
    }


# --------------------------------------------------------------------------------------
# Driver
# --------------------------------------------------------------------------------------
def dumps(obj) -> str:
    return json.dumps(obj, separators=(",", ":"), ensure_ascii=False) + "\n"


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def haversine_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371.0 * math.asin(math.sqrt(h))


def truth_km(trip: dict) -> float:
    """Length of the reference route in km (great-circle length of its arcs)."""
    lat, lon, arcs = trip["nodes"]["lat"], trip["nodes"]["lon"], trip["truth"]["arcs"]
    return sum(haversine_km((lat[u], lon[u]), (lat[v], lon[v])) for u, v in zip(arcs[0::2], arcs[1::2], strict=True))


def read_story_files(story_dir: Path) -> dict[str, tuple[dict, str]]:
    """Story files written by scripts/build_story_data.py (optional: absent means the story fields are simply not added)."""
    found: dict[str, tuple[dict, str]] = {}
    if story_dir.is_dir():
        for p in sorted(story_dir.glob("*.json")):
            text = p.read_text(encoding="utf-8")
            found[p.stem] = (json.loads(text), text)
    return found


def story_summary(story: dict[str, tuple[dict, str]], checks: list) -> dict:
    docs = {tid: d for tid, (d, _) in story.items()}
    full = sorted(t for t, d in docs.items() if d["level"] == "full")
    points = sorted(t for t, d in docs.items() if d["level"] == "points")

    def mean_pct(tids: list[str], stage: str) -> float:
        return round(100 * sum(docs[t]["stages"][stage]["accuracy"] for t in tids) / len(tids), 4)

    block: dict = {
        "levels": {"full": full, "points": points},
        "mean_of_trips_pct": {"nearest_road_accuracy": mean_pct(sorted(docs), "nearest"), "classifier_accuracy": mean_pct(sorted(docs), "classifier")},
        "full_trips_mean_of_trips_pct": {s: mean_pct(full, s) for s in ("nearest", "classifier", "hmm")} if full else {},
        "note": "Re-run of the saved pipeline (docs/11-story-data-feasibility.md). The classifier stage reproduces the saved per-trip numbers for all "
        "ten trips. The HMM and repair stages were re-run from the raw course files and reproduce every saved number exactly for the trips in "
        "levels.full; a trip that does not reproduce exactly is not upgraded and stays at level points (stages nearest and classifier only)."
        if full
        else "Re-run of the saved pipeline (docs/11-story-data-feasibility.md): only the nearest-road and classifier stages are published.",
    }
    for tid in sorted(docs):
        for c in docs[tid]["verification"]:
            checks.append({"check": f"story {tid}: {c['check']}", "ok": bool(c["ok"])})
    return block


def build_all(story_dir: Path | None = None) -> dict[str, str]:
    """Returns {relative output path: file text} for every generated file."""
    story = read_story_files(story_dir if story_dir is not None else OUT / "story")
    hv_rows = read_csv("hmm_vs_classifier_studenttest.csv")
    da_rows = read_csv("direction_error_analysis.csv")
    ev_json = json.loads((RESULTS / "evaluator_predemo_run.json").read_text(encoding="utf-8"))
    tfeat = read_test_features()
    hv = {r["trip_id"]: r for r in hv_rows}
    da = {(r["partition"], r["trip_id"]): r for r in da_rows}
    checks: list = []
    files: dict[str, str] = {}
    trips: dict[str, dict] = {}

    for tid in sorted(hv):
        path = MAPS / f"trip_{tid}_map.html"
        if not path.exists():
            raise Discrepancy(f"no committed map for student-test trip {tid}")
        trips[tid] = build_trip(tid, "student_test", path, hv[tid], da[("student_test", tid)], tfeat.get(tid), checks)
    for path in sorted(MAPS.glob("eda_train_trip_*_map.html")):
        found = re.search(r"eda_train_trip_(\d+)_map", path.name)
        assert found is not None
        tid = found.group(1)
        if tid in hv or ("student_test", tid) in da or ("evaluator_test", tid) in da:
            raise Discrepancy(f"trip {tid} appears both as a training map and in a test partition")
        trips[tid] = build_trip(tid, "training", path, None, None, None, checks)

    index_items = []
    for tid, trip in trips.items():
        text = dumps(trip)
        rel = f"trips/{tid}.json"
        files[rel] = text
        size = len(text.encode())
        if size > MAX_TRIP_BYTES:
            raise Discrepancy(f"{rel} is {size} bytes, over {MAX_TRIP_BYTES}")
        m = trip["metrics"]
        item = {
            "id": tid,
            "partition": trip["partition"],
            "counts_towards_accuracy_claims": trip["counts_towards_accuracy_claims"],
            "has_prediction": trip["has_prediction"],
            "file": rel,
            "bytes": size,
            "bbox": trip["bbox"],
            "n_points": trip["gps"].get("n_total"),
            "n_gps_shown": trip["gps"]["n_shown"],
            "truth_arcs": trip["truth"]["n_arcs"],
        }
        if trip["has_prediction"]:
            item.update(
                pred_arcs=trip["pred"]["n_arcs"],
                hmm_accuracy=m["hmm_accuracy"],
                classifier_only_accuracy=m["classifier_only_accuracy"],
                hmm_continuity_pct_after_repair=m["hmm_continuity_pct_after_repair"],
            )
        lat0, lon0, lat1, lon1 = trip["bbox"]
        item["centre"] = [round((lat0 + lat1) / 2, 4), round((lon0 + lon1) / 2, 4)]
        item["truth_km"] = round(truth_km(trip), 2)
        if tid in story:
            doc, doc_text = story[tid]
            if not trip["has_prediction"] or doc["id"] != tid or doc["n_total"] != trip["gps"]["n_total"] or doc["n_shown"] != trip["gps"]["n_shown"]:
                raise Discrepancy(f"story/{tid}.json does not match trips/{tid}.json (trip id, n_total or n_shown)")
            item["story"] = {
                "level": doc["level"],
                "file": f"story/{tid}.json",
                "bytes": len(doc_text.encode()),
                "nearest_road_accuracy": doc["stages"]["nearest"]["accuracy"],
                "classifier_accuracy": doc["stages"]["classifier"]["accuracy"],
            }
        index_items.append(item)
    unknown = sorted(set(story) - set(trips))
    if unknown:
        raise Discrepancy(f"story files for trips that do not exist: {unknown}")
    index_items.sort(key=lambda i: (i["partition"] != "student_test", i["id"]))

    story_block = story_summary(story, checks) if story else None
    summary = build_summary(hv_rows, da_rows, ev_json, trips, checks)
    if story_block is not None:
        summary["story"] = story_block
    models = build_models(summary, checks)  # before summary is serialised, so its checks land in summary["verification"]
    files["summary.json"] = dumps(summary)
    files["models.json"] = dumps(models)
    files["index.json"] = dumps(
        {
            "schema_version": SCHEMA_VERSION,
            "n_trips": len(index_items),
            "partitions": {
                "student_test": "held out from training; HMM sigma and beta were chosen on these, so a development result",
                "training": "used to train the classifier; geometry and reference route only, never part of an accuracy claim",
                "evaluator": "metrics only (see summary.json); no geometry exists in the repository",
            },
            "trips": index_items,
        }
    )
    total = sum(len(t.encode()) for t in files.values())
    if total > MAX_TOTAL_BYTES:
        raise Discrepancy(f"total {total} bytes is over {MAX_TOTAL_BYTES}")
    manifest: dict = {"inputs_sha256": {p: sha256(ROOT / p) for p in input_paths()}}
    if story:
        manifest["story_outputs_sha256"] = {f"story/{tid}.json": hashlib.sha256(text.encode()).hexdigest() for tid, (_, text) in sorted(story.items())}
    files["MANIFEST.json"] = dumps(manifest)
    return files


def input_paths() -> list[str]:
    paths = [
        "results/hmm_vs_classifier_studenttest.csv",
        "results/direction_error_analysis.csv",
        "results/evaluator_predemo_run.json",
        "results/test_features.csv",
        "results/five_model_comparison.csv",
        "results/tuned_vs_untuned.csv",
        "results/hmm_param_sweep.csv",
        "results/best_tuned_model.joblib",
        "results/model_checksums.sha256",
    ]
    paths += sorted(p.relative_to(ROOT).as_posix() for p in MAPS.glob("*.html"))
    return paths


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[1])
    ap.add_argument("--out", default=str(OUT))
    ap.add_argument("--check", action="store_true", help="do not write; exit 1 if the files on disk differ from a fresh build")
    args = ap.parse_args(argv)
    out = Path(args.out)
    try:
        files = build_all(out / "story")
    except Discrepancy as e:
        print(f"DISCREPANCY: {e}", file=sys.stderr)
        return 2
    if args.check:
        bad = [rel for rel, text in files.items() if not (out / rel).exists() or (out / rel).read_text(encoding="utf-8") != text]
        print("up to date" if not bad else f"out of date: {bad}")
        return 1 if bad else 0
    for rel, text in files.items():
        p = out / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
    sizes = {rel: len(t.encode()) for rel, t in files.items()}
    print(f"wrote {len(files)} files, {sum(sizes.values()):,} bytes to {out}")
    for rel, n in sorted(sizes.items()):
        print(f"  {rel:28s} {n:>9,}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
