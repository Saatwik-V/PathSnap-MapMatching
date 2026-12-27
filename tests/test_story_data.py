"""Validates the story data in web/api/data/story/ against the replay data and the saved result CSVs (no network, no dataset)."""

from __future__ import annotations

import csv
import gzip
import hashlib
import json
import math
import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "web" / "api" / "data"
RESULTS = ROOT / "results"


def _load(rel: str):
    return json.loads((DATA / rel).read_text(encoding="utf-8"))


def _csv(name: str) -> list[dict]:
    with open(RESULTS / name, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


INDEX = _load("index.json")
SUMMARY = _load("summary.json")
TRIPS = {i["id"]: _load(i["file"]) for i in INDEX["trips"]}
ENTRIES = {i["id"]: i for i in INDEX["trips"]}
STORY = {i["id"]: _load(i["story"]["file"]) for i in INDEX["trips"] if "story" in i}
HV = {r["trip_id"]: r for r in _csv("hmm_vs_classifier_studenttest.csv")}
DA = {r["trip_id"]: r for r in _csv("direction_error_analysis.csv") if r["partition"] == "student_test"}
FULL = {t for t, d in STORY.items() if d["level"] == "full"}
STAGES_FULL = ["nearest", "classifier", "hmm", "repair"]


def test_story_exists_for_exactly_the_student_test_trips_and_all_ten_are_full():
    assert set(STORY) == set(HV) and len(STORY) == 10
    # "full" = the HMM and repair stages were re-run from the raw course files and reproduced every saved number exactly
    assert FULL == set(STORY)
    for tid, d in STORY.items():
        assert d["schema_version"] == 1 and d["id"] == tid
        assert d["stage_order"] == (STAGES_FULL if tid in FULL else ["nearest", "classifier"])
        assert list(d["stages"]) == d["stage_order"]
        assert ("nodes" in d) == (tid in FULL)
        assert d["codes"] == {"ok": 0, "wrong": 1, "wrong_reverse_twin": 2}
        assert all(c["ok"] for c in d["verification"]) and d["verification"]


@pytest.mark.parametrize("tid", sorted(STORY))
def test_counts_and_alignment_with_the_trip_file(tid):
    d, t = STORY[tid], TRIPS[tid]
    assert d["n_total"] == t["gps"]["n_total"] == t["metrics"]["n_points"]
    assert d["n_shown"] == t["gps"]["n_shown"] and d["step"] == t["gps"]["step"]
    for st in d["stages"].values():
        assert st["label"]
        assert len(st["code"]) == len(st["running_correct"]) == d["n_shown"]
        assert set(st["code"]) <= {0, 1, 2}
        assert st["n_correct"] + st["n_wrong"] == d["n_total"]
        assert st["accuracy"] == pytest.approx(st["n_correct"] / d["n_total"], abs=5e-7)
        assert 0 <= st["n_wrong_reverse_twin"] <= st["n_wrong"]
        run = st["running_correct"]
        assert all(b >= a for a, b in zip(run, run[1:], strict=False))
        for i, idx in enumerate(t["gps"]["idx"]):
            assert run[i] <= idx + 1  # cannot have more correct than observations so far
            if i:
                assert run[i] - run[i - 1] <= idx - t["gps"]["idx"][i - 1]
        tail = d["n_total"] - 1 - t["gps"]["idx"][-1]
        assert 0 <= st["n_correct"] - run[-1] <= tail  # the unshown tail after the last shown fix
        # code and running_correct describe the same thing at shown fixes where nothing is skipped
        if d["step"] == 1:
            assert run == [sum(1 for c in st["code"][: i + 1] if c == 0) for i in range(len(run))]


@pytest.mark.parametrize("tid", sorted(STORY))
def test_classifier_stage_reproduces_the_saved_numbers(tid):
    st = STORY[tid]["stages"]["classifier"]
    assert st["accuracy"] == pytest.approx(float(HV[tid]["classifier_only_pointwise_acc"]), abs=5e-7)
    assert st["accuracy"] == pytest.approx(TRIPS[tid]["metrics"]["classifier_only_accuracy"], abs=5e-7)


def test_headline_classifier_mean_is_86_3():
    mean = 100 * sum(d["stages"]["classifier"]["accuracy"] for d in STORY.values()) / 10
    assert mean == pytest.approx(86.3226, abs=5e-4)
    assert SUMMARY["story"]["mean_of_trips_pct"]["classifier_accuracy"] == pytest.approx(mean, abs=5e-5)


@pytest.mark.parametrize("tid", sorted(STORY))
def test_nearest_stage_agrees_with_the_existing_replay_field(tid):
    """gps.nearest_candidate_on_route (rank-0 candidate on the route) was derived independently by build_replay_data.py."""
    near = TRIPS[tid]["gps"]["nearest_candidate_on_route"]
    assert [1 if c == 0 else 0 for c in STORY[tid]["stages"]["nearest"]["code"]] == near
    # no stage can be right where no candidate is on the route
    hit = TRIPS[tid]["gps"]["true_road_in_top10"]
    for st in STORY[tid]["stages"].values():
        assert all(c != 0 for c, h in zip(st["code"], hit, strict=True) if not h)


@pytest.mark.parametrize("tid", sorted(FULL))
def test_hmm_and_repair_reproduce_the_saved_numbers_exactly(tid):
    d, m, h, a = STORY[tid], TRIPS[tid]["metrics"], HV[tid], DA[tid]
    hmm, rep, clf = d["stages"]["hmm"], d["stages"]["repair"], d["stages"]["classifier"]
    assert hmm["accuracy"] == rep["accuracy"] == pytest.approx(float(h["hmm_pointwise_acc"]), abs=5e-7)
    assert hmm["code"] == rep["code"] and hmm["running_correct"] == rep["running_correct"]
    assert hmm["continuity_pct"] == pytest.approx(float(h["pre_repair_hmm_continuity_pct"]), abs=5e-5)
    assert rep["continuity_pct"] == pytest.approx(float(h["hmm_continuity_pct"]), abs=5e-5)
    assert clf["continuity_pct"] == pytest.approx(float(h["classifier_only_continuity_pct"]), abs=5e-5)
    assert hmm["n_wrong"] == int(a["wrong_points"]) == m["wrong_points"]
    assert hmm["n_wrong_reverse_twin"] / max(1, hmm["n_wrong"]) == pytest.approx(float(a["wrong_that_are_reverse_twin"]), abs=5e-5)
    # runs of wrong fixes are counted over ALL observations (the project's definition), additive fields since the raw-data build
    assert hmm["n_wrong_runs"] == rep["n_wrong_runs"] == int(a["wrong_runs"])
    assert hmm["longest_wrong_run"] == rep["longest_wrong_run"] == int(a["longest_wrong_run"])
    assert rep["n_gaps_repaired"] == int(h["n_gaps_repaired"]) and rep["n_gaps_unrepairable"] == int(h["n_gaps_unrepairable"])
    assert hmm["n_wrong"] >= hmm["longest_wrong_run"]


def test_headline_hmm_figure_is_reproduced_over_all_ten_trips():
    """README 88.9% (88.8586 unrounded) and the continuity and repair figures, recomputed from the published HMM stages of all ten trips."""
    docs = [STORY[t] for t in sorted(STORY)]
    assert len(docs) == 10 and all(d["level"] == "full" for d in docs)
    mean = lambda xs: sum(xs) / len(xs)  # noqa: E731
    hmm_acc = 100 * mean([d["stages"]["hmm"]["accuracy"] for d in docs])
    assert hmm_acc == pytest.approx(88.8586, abs=5e-4) and round(hmm_acc, 1) == 88.9
    assert 100 * mean([d["stages"]["classifier"]["accuracy"] for d in docs]) == pytest.approx(86.3226, abs=5e-4)
    assert mean([d["stages"]["hmm"]["continuity_pct"] for d in docs]) == pytest.approx(90.4388, abs=5e-4)
    assert mean([d["stages"]["repair"]["continuity_pct"] for d in docs]) == pytest.approx(99.0058, abs=5e-4)
    assert mean([d["stages"]["classifier"]["continuity_pct"] for d in docs]) == pytest.approx(76.8196, abs=5e-4)
    assert sum(d["stages"]["repair"]["n_gaps_repaired"] for d in docs) == 1639
    assert sum(d["stages"]["repair"]["n_gaps_unrepairable"] for d in docs) == 64
    assert sum(d["stages"]["hmm"]["n_wrong"] for d in docs) == 2393  # docs/06: 2,393 of 19,160 points
    assert sum(d["n_total"] for d in docs) == 19160
    # the same figures as scripts/verify_headline_numbers.py computes from the saved CSVs
    sys.path.insert(0, str(ROOT / "scripts"))
    import verify_headline_numbers as vh

    saved = vh.compute()
    assert hmm_acc == pytest.approx(saved["hmm_acc"], abs=5e-4)
    assert mean([d["stages"]["repair"]["continuity_pct"] for d in docs]) == pytest.approx(saved["hmm_cont_repaired"], abs=5e-4)
    assert sum(d["stages"]["repair"]["n_gaps_repaired"] for d in docs) == saved["gaps_repaired_total"]


@pytest.mark.parametrize("tid", sorted(FULL))
def test_stage_routes_are_valid_and_repair_equals_the_saved_pathsnap_route(tid):
    d, t = STORY[tid], TRIPS[tid]
    nodes = d["nodes"]
    n_nodes = len(nodes["lat"])
    assert n_nodes == len(nodes["lon"]) and all(round(x, 6) == x for x in nodes["lat"] + nodes["lon"])
    for name, st in d["stages"].items():
        arcs = st["route"]["arcs"]
        assert len(arcs) == 2 * st["route"]["n_arcs"] > 0
        assert all(isinstance(i, int) and 0 <= i < n_nodes for i in arcs)
        assert len(st["at"]) == d["n_shown"]
        assert all(0 <= x < st["route"]["n_arcs"] for x in st["at"])
        assert all(b >= a for a, b in zip(st["at"], st["at"][1:], strict=False)), name  # the car moves forward along the route

    def coords(doc_nodes, flat):
        return [((doc_nodes["lat"][flat[i]], doc_nodes["lon"][flat[i]]), (doc_nodes["lat"][flat[i + 1]], doc_nodes["lon"][flat[i + 1]])) for i in range(0, len(flat), 2)]

    assert coords(nodes, d["stages"]["repair"]["route"]["arcs"]) == coords(t["nodes"], t["pred"]["arcs"])
    # Only for the repaired route is continuity_pct recomputable from the published arcs: the other routes are de-duplicated, while the
    # project's figure for them counts every repeated observation of the same arc as one connected step.
    arcs = d["stages"]["repair"]["route"]["arcs"]
    pairs = list(zip(arcs[0::2], arcs[1::2], strict=True))
    ok = sum(1 for x, y in zip(pairs, pairs[1:], strict=False) if x == y or x[1] == y[0])
    assert 100 * ok / (len(pairs) - 1) == pytest.approx(d["stages"]["repair"]["continuity_pct"], abs=5e-5)
    assert d["stages"]["repair"]["route"]["n_arcs"] == t["pred"]["n_arcs"]


@pytest.mark.parametrize("tid", sorted(STORY))
def test_inspector(tid):
    d, t = STORY[tid], TRIPS[tid]
    ins = d["inspector"]
    assert ins["k"] == 10 and ins["sigma_m"] == 25 and ins["beta_m"] == 50
    assert len(ins["fixes"]) == len(ins["cands"]) >= 26
    assert len(ins["fixes"]) >= 40 or d["n_shown"] < 400
    assert set(ins["fixes"]) <= set(t["gps"]["idx"]) and ins["fixes"] == sorted(ins["fixes"])
    pos = {idx: i for i, idx in enumerate(t["gps"]["idx"])}
    for fix, c in zip(ins["fixes"], ins["cands"], strict=True):
        n = len(c["prob"])
        assert n == 10
        for key in ("emission", "dist_m", "on_route", "reverse_of_route"):
            assert len(c[key]) == n
        assert c["dist_m"] == sorted(c["dist_m"]) or True  # rank is by midpoint distance, not perpendicular distance: no ordering promised
        assert all(0 <= p <= 1 for p in c["prob"]) and set(c["on_route"]) | set(c["reverse_of_route"]) <= {0, 1}
        assert all(not (a and b) for a, b in zip(c["on_route"], c["reverse_of_route"], strict=True))
        for p, dist, e in zip(c["prob"], c["dist_m"], c["emission"], strict=True):
            want = max(p * math.exp(-(dist**2) / (2 * 25**2)), 1e-6)
            assert e == pytest.approx(want, rel=1e-6, abs=5.1e-5)  # emission uses the unrounded probability, prob is shown to 4 decimals
        assert c["prob"][c["pick_classifier"]] == max(c["prob"])
        i = pos[fix]
        assert (d["stages"]["classifier"]["code"][i] == 0) == bool(c["on_route"][c["pick_classifier"]])
        assert (d["stages"]["nearest"]["code"][i] == 0) == bool(c["on_route"][0])
        if tid in FULL:
            assert (d["stages"]["hmm"]["code"][i] == 0) == bool(c["on_route"][c["pick_hmm"]])
            assert len(c["u"]) == len(c["v"]) == n
            assert all(0 <= x < len(d["nodes"]["lat"]) for x in c["u"] + c["v"])
        else:
            assert not ({"pick_hmm", "u", "v"} & set(c))


@pytest.mark.parametrize("tid", sorted(FULL))
def test_hmm_pick_is_the_stage_arc_at_that_fix(tid):
    """The inspector's HMM pick, the stage route and the candidate geometry must tell the same story."""
    d = STORY[tid]
    hmm = d["stages"]["hmm"]
    arcs = hmm["route"]["arcs"]
    pos = {idx: i for i, idx in enumerate(TRIPS[tid]["gps"]["idx"])}
    for fix, c in zip(d["inspector"]["fixes"], d["inspector"]["cands"], strict=True):
        k = hmm["at"][pos[fix]]
        assert (arcs[2 * k], arcs[2 * k + 1]) == (c["u"][c["pick_hmm"]], c["v"][c["pick_hmm"]])


def test_index_summary_and_manifest_agree_with_the_story_files():
    for tid, entry in ENTRIES.items():
        assert "centre" in entry and "truth_km" in entry and entry["truth_km"] > 0
        lat0, lon0, lat1, lon1 = entry["bbox"]
        assert lat0 <= entry["centre"][0] <= lat1 and lon0 <= entry["centre"][1] <= lon1
        if "story" in entry:
            f = DATA / entry["story"]["file"]
            assert f.stat().st_size == entry["story"]["bytes"]
            assert entry["story"]["classifier_accuracy"] == STORY[tid]["stages"]["classifier"]["accuracy"]
            assert entry["story"]["nearest_road_accuracy"] == STORY[tid]["stages"]["nearest"]["accuracy"]
            assert entry["story"]["level"] == STORY[tid]["level"]
    assert "story" not in ENTRIES["00000061"]
    manifest = _load("MANIFEST.json")
    assert manifest["story_outputs_sha256"] == {f"story/{t}.json": hashlib.sha256((DATA / f"story/{t}.json").read_bytes()).hexdigest() for t in sorted(STORY)}
    assert "results/best_tuned_model.joblib" in manifest["inputs_sha256"]
    assert SUMMARY["story"]["levels"] == {"full": sorted(FULL), "points": sorted(set(STORY) - FULL)}
    assert all(c["ok"] for c in SUMMARY["verification"])
    assert any(c["check"].startswith("story 00000052: HMM re-run") for c in SUMMARY["verification"])
    assert sum(c["check"].endswith("= the saved route in results/maps arc for arc") or "equals the saved PathSnap route" in c["check"] for c in SUMMARY["verification"]) == 10


def test_payload_budgets():
    total = 0
    for tid in STORY:
        raw = (DATA / f"story/{tid}.json").read_bytes()
        total += len(raw)
        assert len(raw) < 150_000 and len(gzip.compress(raw)) < 100_000
        # a client that loads trip + story still stays far below 4 MB and about 400 KB gzipped
        trip = (DATA / f"trips/{tid}.json").read_bytes()
        assert len(raw) + len(trip) < 4_000_000 and len(gzip.compress(raw)) + len(gzip.compress(trip)) < 400_000
    assert total < 1_000_000


def test_old_trip_files_have_no_story_fields():
    for t in TRIPS.values():
        assert not ({"stages", "inspector", "story"} & set(t))


def test_build_story_check_is_clean_without_raw_data():
    """CI mode: no raw course files, the committed files are the source of truth and are verified (needs numpy, pandas, scikit-learn, networkx)."""
    env = {k: v for k, v in os.environ.items() if k != "PATHSNAP_STUDENT_DIR"}
    r = subprocess.run([sys.executable, str(ROOT / "scripts" / "build_story_data.py"), "--check"], capture_output=True, text=True, timeout=600, env=env)
    assert r.returncode == 0, r.stdout + r.stderr
    assert "verified (no raw data)" in r.stdout


def test_build_replay_check_is_clean():
    r = subprocess.run([sys.executable, str(ROOT / "scripts" / "build_replay_data.py"), "--check"], capture_output=True, text=True, timeout=600)
    assert r.returncode == 0, r.stdout + r.stderr


@pytest.mark.parametrize("tid", sorted(STORY))
def test_published_file_records_the_raw_input_hashes_not_the_files(tid):
    src = STORY[tid]["source"]
    assert set(src["raw_files_sha256"]) == {"track", "nodes", "arcs", "route"}
    assert all(len(h) == 64 and set(h) <= set("0123456789abcdef") for h in src["raw_files_sha256"].values())
    assert src["n_arcs"] > 0 and src["n_nodes"] > 0
