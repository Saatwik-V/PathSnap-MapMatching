"""Validates the replay data in web/api/data/ (no network, no dataset, standard library plus pytest)."""

from __future__ import annotations

import csv
import json
import math
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "web" / "api" / "data"
RESULTS = ROOT / "results"

MAX_TRIP_BYTES = 600_000
MAX_TOTAL_BYTES = 5_000_000


def _load(rel: str):
    return json.loads((DATA / rel).read_text(encoding="utf-8"))


def _csv(name: str) -> list[dict]:
    with open(RESULTS / name, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


INDEX = _load("index.json")
SUMMARY = _load("summary.json")
TRIPS = {item["id"]: _load(item["file"]) for item in INDEX["trips"]}
HV = {r["trip_id"]: r for r in _csv("hmm_vs_classifier_studenttest.csv")}
DA = {(r["partition"], r["trip_id"]): r for r in _csv("direction_error_analysis.csv")}


def _arcs(flat: list[int]) -> list[tuple[int, int]]:
    assert len(flat) % 2 == 0
    return [(flat[i], flat[i + 1]) for i in range(0, len(flat), 2)]


def test_index_lists_every_file_and_sizes_are_under_limits():
    files = sorted(p.name for p in (DATA / "trips").glob("*.json"))
    assert files == sorted(f"{i['id']}.json" for i in INDEX["trips"])
    assert INDEX["n_trips"] == len(INDEX["trips"]) == 11
    for item in INDEX["trips"]:
        size = (DATA / item["file"]).stat().st_size
        assert size == item["bytes"]
        assert size < MAX_TRIP_BYTES, item["id"]
    total = sum(p.stat().st_size for p in DATA.rglob("*") if p.is_file())
    assert total < MAX_TOTAL_BYTES


def test_partitions_are_what_the_repo_documents():
    parts = {i["id"]: i["partition"] for i in INDEX["trips"]}
    student = {r["trip_id"] for (p, _), r in DA.items() if p == "student_test"}
    assert {t for t, p in parts.items() if p == "student_test"} == student == set(HV)
    # the only training trip is the one the technical report calls "training trip 00000061"
    assert {t for t, p in parts.items() if p == "training"} == {"00000061"}
    assert "evaluator" not in parts.values()  # no geometry exists for evaluator trips
    for trip in TRIPS.values():
        assert trip["counts_towards_accuracy_claims"] == (trip["partition"] == "student_test")
        assert trip["has_prediction"] == (trip["partition"] == "student_test")


@pytest.mark.parametrize("tid", sorted(TRIPS))
def test_trip_schema_and_ranges(tid):
    t = TRIPS[tid]
    assert t["schema_version"] == 1 and t["id"] == tid
    nodes = t["nodes"]
    n_nodes = len(nodes["lat"])
    assert n_nodes == len(nodes["lon"]) > 0
    assert all(-90 <= x <= 90 for x in nodes["lat"]) and all(-180 <= x <= 180 for x in nodes["lon"])
    lo_lat, lo_lon, hi_lat, hi_lon = t["bbox"]
    assert lo_lat < hi_lat and lo_lon < hi_lon
    g = t["gps"]
    for coord in zip(nodes["lat"], nodes["lon"], strict=True):
        assert lo_lat <= coord[0] <= hi_lat and lo_lon <= coord[1] <= hi_lon
    for lat, lon in zip(g["lat"], g["lon"], strict=True):
        assert lo_lat <= lat <= hi_lat and lo_lon <= lon <= hi_lon
    for layer in ("network", "truth") + (("pred",) if t["has_prediction"] else ()):
        arcs = t[layer]["arcs"]
        assert len(arcs) == 2 * t[layer]["n_arcs"] > 0
        assert all(isinstance(i, int) and 0 <= i < n_nodes for i in arcs)
    assert ("pred" in t) == t["has_prediction"]
    # 6-decimal precision
    assert all(round(x, 6) == x for x in nodes["lat"] + nodes["lon"] + g["lat"] + g["lon"])
    # GPS columns have equal length, indices increase by a constant step starting at 0
    n = g["n_shown"]
    for col in ("idx", "lat", "lon", "t", "speed_mps"):
        assert len(g[col]) == n
    assert g["idx"][0] == 0
    assert all(b - a == g["step"] for a, b in zip(g["idx"], g["idx"][1:], strict=False))
    assert all(b >= a for a, b in zip(g["t"], g["t"][1:], strict=False))
    if t["has_prediction"]:
        assert len(t["pred"]["arc_class"]) == t["pred"]["n_arcs"]
        assert set(t["pred"]["arc_class"]) <= {0, 1, 2}
        assert len(g["true_road_in_top10"]) == len(g["nearest_candidate_on_route"]) == n
        assert set(g["true_road_in_top10"]) | set(g["nearest_candidate_on_route"]) <= {0, 1}
        assert "correct" not in g  # per-point correctness of PathSnap is not derivable; it must not be invented


@pytest.mark.parametrize("tid", sorted(HV))
def test_gps_count_and_metrics_match_the_csvs(tid):
    t, h, d = TRIPS[tid], HV[tid], DA[("student_test", tid)]
    n = int(h["n_timesteps"])
    g = t["gps"]
    assert g["n_total"] == t["metrics"]["n_points"] == int(d["n_points"]) == n
    assert g["step"] == max(1, n // 500)
    assert g["n_shown"] == math.ceil(n / g["step"])
    m = t["metrics"]
    assert m["hmm_accuracy"] == pytest.approx(float(h["hmm_pointwise_acc"]), abs=1e-9)
    assert m["hmm_accuracy"] == pytest.approx(float(d["strict_top1"]), abs=5e-5)  # CSV stores 4 decimals
    assert m["classifier_only_accuracy"] == pytest.approx(float(h["classifier_only_pointwise_acc"]), abs=1e-9)
    assert m["direction_agnostic_accuracy"] == pytest.approx(float(d["direction_agnostic_top1"]), abs=1e-9)
    assert m["classifier_only_continuity_pct"] == pytest.approx(float(h["classifier_only_continuity_pct"]), abs=1e-9)
    assert m["hmm_continuity_pct_before_repair"] == pytest.approx(float(h["pre_repair_hmm_continuity_pct"]), abs=1e-9)
    assert m["hmm_continuity_pct_after_repair"] == pytest.approx(float(h["hmm_continuity_pct"]), abs=1e-9)
    assert (m["gaps_repaired"], m["gaps_unrepairable"]) == (int(h["n_gaps_repaired"]), int(h["n_gaps_unrepairable"]))
    assert m["wrong_points"] == int(d["wrong_points"])
    assert abs(m["wrong_points"] - (1 - m["hmm_accuracy"]) * n) < 0.51
    assert m["wrong_reverse_twin_share"] == pytest.approx(float(d["wrong_that_are_reverse_twin"]), abs=1e-9)


@pytest.mark.parametrize("tid", sorted(HV))
def test_route_geometry_reproduces_the_saved_continuity(tid):
    """Independent proof that `pred` is the repaired route: its own continuity equals the CSV figure, and the number of
    broken joins equals the CSV's unrepairable-gap count."""
    t, h = TRIPS[tid], HV[tid]
    pred = _arcs(t["pred"]["arcs"])
    joins = list(zip(pred, pred[1:], strict=False))
    ok = sum(1 for a, b in joins if a == b or a[1] == b[0])
    assert 100 * ok / len(joins) == pytest.approx(float(h["hmm_continuity_pct"]), abs=1e-6)
    assert len(joins) - ok == int(h["n_gaps_unrepairable"])
    # data_quality_notes.md says the reference routes are 100% continuous walks. The saved maps show that is true for 9 of the
    # 10 trips; trip 00000076 has one jump (about 15 m) after its 13th arc. Pin that down so a change is noticed.
    truth = _arcs(t["truth"]["arcs"])
    breaks = sum(1 for a, b in zip(truth, truth[1:], strict=False) if a[1] != b[0])
    assert breaks == (1 if tid == "00000076" else 0)


@pytest.mark.parametrize("tid", sorted(HV))
def test_arc_classes_match_geometry(tid):
    t = TRIPS[tid]
    truth = set(_arcs(t["truth"]["arcs"]))
    rev = {(v, u) for u, v in truth}
    expect = [0 if a in truth else (1 if a in rev else 2) for a in _arcs(t["pred"]["arcs"])]
    assert t["pred"]["arc_class"] == expect


@pytest.mark.parametrize("tid", sorted(HV))
def test_candidate_ceiling_matches_the_diagnostics_csv(tid):
    """The 'no true candidate' share in direction_error_analysis.csv can be recomputed for the shown subsample only
    approximately; for trips shown at step 1 it must match exactly."""
    t = TRIPS[tid]
    g = t["gps"]
    miss = 1 - sum(g["true_road_in_top10"]) / g["n_shown"]
    tol = 5.1e-5 if g["step"] == 1 else 0.03
    assert miss == pytest.approx(float(DA[("student_test", tid)]["no_true_candidate_share"]), abs=tol)


def test_training_trip_is_marked_and_has_no_prediction():
    t = TRIPS["00000061"]
    assert t["partition"] == "training" and t["counts_towards_accuracy_claims"] is False
    assert "pred" not in t and t["metrics"] == {}
    assert ("n_total" in t["gps"]) != ("n_total_range" in t["gps"])


def _readme_results() -> dict:
    text = (ROOT / "README.md").read_text(encoding="utf-8")

    def row(label: str) -> tuple[float, float]:
        m = re.search(rf"\|\s*{re.escape(label)}\s*\|\s*\**([\d.]+)%\**\s*\|\s*\**([\d.]+)%\**\s*\|", text)
        assert m, label
        return float(m.group(1)), float(m.group(2))

    return {
        "clf": row("Classifier alone"),
        "hmm": row("+ HMM and Viterbi"),
        "rep": row("+ connectivity repair"),
        "twin": float(re.search(r"about (\d+)% of the wrong points are on the opposite-direction twin", text).group(1)),
    }


def test_summary_reproduces_the_readme_headline_numbers():
    r = _readme_results()
    s = SUMMARY["student_test"]
    m = s["mean_of_trips_pct"]
    assert m["classifier_only_accuracy"] == pytest.approx(r["clf"][0], abs=0.05)
    assert m["classifier_only_continuity"] == pytest.approx(r["clf"][1], abs=0.05)
    assert m["hmm_accuracy"] == pytest.approx(r["hmm"][0], abs=0.05)
    assert m["hmm_continuity_before_repair"] == pytest.approx(r["hmm"][1], abs=0.05)
    assert m["hmm_plus_repair_accuracy"] == pytest.approx(r["rep"][0], abs=0.05)
    assert m["hmm_continuity_after_repair"] == pytest.approx(r["rep"][1], abs=0.05)
    assert 100 * s["direction_errors"]["pooled_share_of_wrong_points_on_twin"] == pytest.approx(r["twin"], abs=2.0)
    assert (s["pooled_over_points"]["wrong_points"], s["pooled_over_points"]["points"]) == (2393, 19160)
    assert (s["repair"]["gaps_repaired"], s["repair"]["gaps_unrepairable"]) == (1639, 64)
    assert s["direction_errors"]["trips_where_hmm_beat_classifier"] == 10


def test_summary_matches_a_fresh_recomputation_from_the_csvs():
    rows = list(HV.values())
    mean = lambda xs: sum(xs) / len(xs)  # noqa: E731
    m = SUMMARY["student_test"]["mean_of_trips_pct"]
    assert m["classifier_only_accuracy"] == pytest.approx(100 * mean([float(r["classifier_only_pointwise_acc"]) for r in rows]), abs=1e-3)
    assert m["hmm_accuracy"] == pytest.approx(100 * mean([float(r["hmm_pointwise_acc"]) for r in rows]), abs=1e-3)
    assert m["hmm_continuity_after_repair"] == pytest.approx(mean([float(r["hmm_continuity_pct"]) for r in rows]), abs=1e-3)
    d = [r for (p, _), r in DA.items() if p == "student_test"]
    twin = sum(round(float(r["wrong_that_are_reverse_twin"]) * int(r["wrong_points"])) for r in d)
    wrong = sum(int(r["wrong_points"]) for r in d)
    assert SUMMARY["student_test"]["direction_errors"]["pooled_share_of_wrong_points_on_twin"] == pytest.approx(twin / wrong, abs=1e-4)


def test_summary_table_covers_all_twenty_trips_and_flags_geometry():
    table = SUMMARY["trips"]
    assert len(table) == 20
    assert sum(1 for r in table if r["partition"] == "student_test") == 10
    assert sum(1 for r in table if r["partition"] == "evaluator") == 10
    for r in table:
        assert r["has_geometry"] == (r["id"] in TRIPS)
        if r["partition"] == "evaluator":
            assert "latency_ms" in r and "hmm_continuity_pct_after_repair" not in r
    assert all(c["ok"] for c in SUMMARY["verification"]) and SUMMARY["verification"]


def test_build_script_is_deterministic_and_up_to_date():
    from scripts import build_replay_data as b

    files = b.build_all()
    for rel, text in files.items():
        assert (DATA / rel).read_text(encoding="utf-8") == text, f"{rel} is stale: run python scripts/build_replay_data.py"


def test_no_secrets_or_urls_in_data_files():
    for p in DATA.rglob("*.json"):
        text = p.read_text(encoding="utf-8")
        assert "http://" not in text and "https://" not in text, p.name


# ---- models.json (five-model comparison, tuning, HMM settings grid) -------------------------------------------------

MODELS = _load("models.json")


def test_models_match_the_five_model_csv():
    rows = _csv("five_model_comparison.csv")
    assert [m["name"] for m in MODELS["models"]] == [r["Model"] for r in rows]
    for m, r in zip(MODELS["models"], rows, strict=True):
        assert m["cv_macro_f1"] == float(r["CV Macro F1"])
        assert m["cv_top1_accuracy"] == pytest.approx(float(r["Top-1 Accuracy"].rstrip("%")) / 100)
        assert m["student_test_top1_accuracy"] == pytest.approx(float(r["Student-Test Top-1 Accuracy"].rstrip("%")) / 100)
        assert m["route_continuity_pct"] == float(r["Route Continuity"].rstrip("%"))
        assert 0 <= m["cv_top1_accuracy"] <= 1 and 0 <= m["student_test_top1_accuracy"] <= 1  # fractions, not percentages
        assert 0 <= m["route_continuity_pct"] <= 100


def test_models_derived_claims_reproduce_the_docs():
    d = MODELS["derived"]
    assert d["best_cv_macro_f1_model"] == "Multi-Layer Perceptron (MLP)"
    assert d["histgb_gap_to_best_cv_macro_f1"] == pytest.approx(0.0044)  # docs/results/headline-numbers.md: 0.0044
    assert d["mlp_to_histgb_train_time_ratio"] == pytest.approx(18.98, abs=0.01)  # "about 19x"
    assert d["student_test_top1_accuracy_range"] == [0.8068, 0.8488]  # 80.68% to 84.88%
    assert d["student_test_macro_f1_spread"] == pytest.approx(0.0367)


def test_models_tuning_pair_matches_the_docs():
    t = MODELS["tuning"]
    assert (t["untuned"]["cv_macro_f1"], t["tuned"]["cv_macro_f1"]) == (0.7908, 0.797)
    assert (t["untuned"]["student_test_top1_accuracy"], t["tuned"]["student_test_top1_accuracy"]) == (0.8488, 0.8499)


def test_models_hmm_grid_is_complete_and_the_chosen_cell_is_the_headline():
    g = MODELS["hmm_settings"]
    assert len(g["cells"]) == len(g["sigma_m"]) * len(g["beta_m"]) == 20
    assert {(c["sigma_m"], c["beta_m"]) for c in g["cells"]} == {(s, b) for s in g["sigma_m"] for b in g["beta_m"]}
    chosen = next(c for c in g["cells"] if (c["sigma_m"], c["beta_m"]) == (g["chosen"]["sigma_m"], g["chosen"]["beta_m"]))
    mean = SUMMARY["student_test"]["mean_of_trips_pct"]
    assert chosen["accuracy"] * 100 == pytest.approx(mean["hmm_accuracy"], abs=1e-4)
    assert chosen["continuity_pct_after_repair"] == pytest.approx(mean["hmm_continuity_after_repair"], abs=1e-4)
    accs = [c["accuracy"] for c in g["cells"]]
    assert round(min(accs), 3) == 0.869 and round(max(accs), 3) == 0.889  # docs/06: 86.9% to 88.9%


def test_models_checks_are_in_the_verification_log():
    checks = [c["check"] for c in SUMMARY["verification"]]
    assert any(c.startswith("five models:") for c in checks) and any("HMM sweep" in c for c in checks)
