"""Tests of scripts/build_story_data.py: input validation, verification of the committed files, and the raw-data re-run on a SYNTHETIC trip.

The real raw course files are not in the repository, so CI exercises the maintainer build on the synthetic toy data of pathsnap_toy.py
(never reported as a result) and verifies the committed story files without raw data. The full re-run on the course files is a
maintainer step (it is run when PATHSNAP_STUDENT_DIR is set; skipped otherwise).
"""

from __future__ import annotations

import json
import os
import shutil
import sys
from pathlib import Path

import networkx as nx
import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import pathsnap_config as cfg
from hmm_viterbi.viterbi import GraphDistanceIndex, decode_viterbi, load_trip_graph, prepare_trip_context, repair_route_gaps
from model_evaluation.analyze_direction_errors import analyse_trip
from model_io import load_model_bundle
from scripts import build_story_data as bs
from scripts.build_replay_data import Discrepancy

STORY_DIR = ROOT / "web" / "api" / "data" / "story"
IDS = ["00000007", "00000052"]


# ---------------------------------------------------------------- validated location of the raw files
def _fake_root(tmp_path: Path, ids=IDS) -> Path:
    for tid in ids:
        (tmp_path / tid).mkdir()
        for ext in bs.RAW_EXTENSIONS:
            (tmp_path / tid / f"{tid}.{ext}").write_text("0 0\n")
    return tmp_path


def test_student_dir_unset_or_empty_means_no_raw_data():
    assert bs.student_dir_from_env(IDS, {}) is None
    assert bs.student_dir_from_env(IDS, {bs.STUDENT_DIR_ENV: "  "}) is None


def test_student_dir_accepts_a_complete_folder(tmp_path):
    root = _fake_root(tmp_path)
    assert bs.student_dir_from_env(IDS, {bs.STUDENT_DIR_ENV: str(root)}) == root.resolve()


def test_student_dir_rejects_missing_folder_missing_file_and_bad_ids(tmp_path):
    with pytest.raises(Discrepancy, match="existing directory"):
        bs.student_dir_from_env(IDS, {bs.STUDENT_DIR_ENV: str(tmp_path / "nope")})
    root = _fake_root(tmp_path)
    (root / IDS[1] / f"{IDS[1]}.arcs").unlink()
    with pytest.raises(Discrepancy, match="regular file"):
        bs.student_dir_from_env(IDS, {bs.STUDENT_DIR_ENV: str(root)})
    with pytest.raises(Discrepancy, match="unexpected trip id"):
        bs.student_dir_from_env(["../etc"], {bs.STUDENT_DIR_ENV: str(root)})


def test_student_dir_rejects_a_symlink_that_leaves_the_folder(tmp_path):
    outside = tmp_path / "outside.txt"
    outside.write_text("0 0\n")
    root = _fake_root(tmp_path / "root") if (tmp_path / "root").mkdir() is None else None
    assert root is not None
    victim = root / IDS[0] / f"{IDS[0]}.track"
    victim.unlink()
    try:
        victim.symlink_to(outside)
    except OSError:
        pytest.skip("symlinks not available")
    with pytest.raises(Discrepancy, match="regular file"):
        bs.student_dir_from_env(IDS, {bs.STUDENT_DIR_ENV: str(root)})


def test_writing_without_raw_data_is_refused(monkeypatch, capsys):
    monkeypatch.delenv(bs.STUDENT_DIR_ENV, raising=False)
    assert bs.main([]) == 2
    assert bs.STUDENT_DIR_ENV in capsys.readouterr().err


def test_a_bad_environment_value_stops_the_build(monkeypatch, tmp_path, capsys):
    monkeypatch.setenv(bs.STUDENT_DIR_ENV, str(tmp_path / "missing"))
    assert bs.main(["--check"]) == 2
    assert "DISCREPANCY" in capsys.readouterr().err


def test_there_is_no_path_argument():
    with pytest.raises(SystemExit):
        bs.main(["--out", "/tmp/x"])
    with pytest.raises(SystemExit):
        bs.main(["--student-dir", "/tmp/x"])


# ---------------------------------------------------------------- verification of the committed files (what CI runs)
@pytest.fixture(scope="module")
def tampered_root(tmp_path_factory) -> Path:
    d = tmp_path_factory.mktemp("story_copy")
    for p in STORY_DIR.glob("*.json"):
        shutil.copy(p, d / p.name)
    return d


def test_committed_story_files_verify_without_raw_data():
    assert bs.verify_published(STORY_DIR) == []


def _tamper(root: Path, tid: str, edit) -> list[str]:
    path = root / f"{tid}.json"
    original = path.read_text(encoding="utf-8")
    doc = json.loads(original)
    edit(doc)
    path.write_text(json.dumps(doc, separators=(",", ":")), encoding="utf-8")
    try:
        return bs.verify_published(root)
    finally:
        path.write_text(original, encoding="utf-8")


def test_verification_catches_a_changed_classifier_flag(tampered_root):
    def edit(d):
        d["stages"]["classifier"]["code"][3] = 1 - min(1, d["stages"]["classifier"]["code"][3])

    assert any("classifier" in p and "code" in p for p in _tamper(tampered_root, "00000007", edit))


def test_verification_catches_a_changed_hmm_number(tampered_root):
    def edit(d):
        d["stages"]["repair"]["continuity_pct"] = 99.0

    assert any("continuity" in p for p in _tamper(tampered_root, "00000052", edit))

    def edit2(d):
        d["stages"]["hmm"]["n_wrong"] += 1

    assert any("wrong points" in p for p in _tamper(tampered_root, "00000052", edit2))


def test_verification_catches_a_broken_route_and_a_missing_file(tampered_root):
    def edit(d):
        d["stages"]["repair"]["route"]["arcs"][5] = (d["stages"]["repair"]["route"]["arcs"][5] + 1) % len(d["nodes"]["lat"])

    assert any("continuity recomputed" in p for p in _tamper(tampered_root, "00000009", edit))
    (tampered_root / "00000091.json").rename(tampered_root / "00000091.json.bak")
    try:
        assert any("exactly the ten" in p for p in bs.verify_published(tampered_root))
    finally:
        (tampered_root / "00000091.json.bak").rename(tampered_root / "00000091.json")


def test_verification_catches_a_tampered_inspector_and_a_failed_log(tampered_root):
    def edit(d):
        d["inspector"]["cands"][0]["prob"][0] = 0.1234 if d["inspector"]["cands"][0]["prob"][0] != 0.1234 else 0.4321

    assert any("inspector" in p for p in _tamper(tampered_root, "00000040", edit))

    def edit2(d):
        d["verification"][0]["ok"] = False

    assert any("verification log" in p for p in _tamper(tampered_root, "00000040", edit2))


# ---------------------------------------------------------------- small pure helpers
def test_wrong_runs_dedupe_and_continuity():
    assert bs.wrong_runs(np.array([0, 1, 1, 0, 2, 0, 1])) == [2, 1, 1]
    assert bs.wrong_runs(np.array([0, 0])) == []
    arcs, at = bs.dedupe([4, 4, 7, 7, 7, 4])
    assert arcs == [4, 7, 4] and at == [0, 0, 1, 1, 1, 2]
    ends = {1: (0, 1), 2: (1, 2), 3: (5, 6)}
    assert bs.continuity([1, 2, 2, 3], ends) == pytest.approx(100 * 2 / 3)
    assert bs.continuity([1], ends) == 100.0
    flags = bs.stage_flags(np.array([1, 0, 0]), np.array([False, True, False]))
    assert flags.tolist() == [0, 2, 1]
    block = bs.stage_block("x", flags, [0, 2])
    assert (block["n_correct"], block["n_wrong"], block["n_wrong_reverse_twin"], block["n_wrong_runs"], block["longest_wrong_run"]) == (1, 2, 1, 1, 2)
    assert block["code"] == [0, 1] and block["running_correct"] == [1, 1]


def test_repair_with_index_is_the_projects_repair_plus_positions():
    g = nx.DiGraph()
    for arc_id, (u, v) in enumerate([(0, 1), (1, 2), (2, 3), (3, 4), (9, 8)]):
        g.add_edge(u, v, weight=50.0, arc_id=arc_id)
    ends = {a: (d["arc_id"] and 0 or 0, 0) for a, d in []} or {d["arc_id"]: (u, v) for u, v, d in g.edges(data=True)}
    idx = GraphDistanceIndex(g)
    seq = [0, 0, 3, 4]  # arc 0 -> arc 3 needs bridge arcs 1, 2; arc 3 -> 4 does not connect (4 is (9, 8)) and has no path
    mine, at = bs.repair_with_index(seq, g, ends, idx)
    theirs = repair_route_gaps(seq, g, ends, GraphDistanceIndex(g))
    assert mine == theirs["sequence"] == [0, 1, 2, 3, 4]
    assert at == [0, 0, 3, 4] and theirs["n_repaired"] == 1 and theirs["n_unrepairable"] == 1


# ---------------------------------------------------------------- the raw-data re-run on a SYNTHETIC trip
@pytest.fixture(scope="module")
def toy_case(toy_root):
    """A synthetic student-test trip run through the project's own pipeline, with the numbers the saved CSVs would hold for it."""
    base = os.path.join(toy_root, "student_test")
    tid = sorted(os.listdir(base))[0]
    ctx = prepare_trip_context(tid, base_dir=base)
    r = decode_viterbi(ctx)
    hv = {
        "n_timesteps": r["n_timesteps"], "hmm_pointwise_acc": r["pointwise_accuracy"], "classifier_only_pointwise_acc": r["classifier_only_pointwise_accuracy"],
        "hmm_continuity_pct": r["route_continuity_pct"], "pre_repair_hmm_continuity_pct": r["pre_repair_route_continuity_pct"],
        "classifier_only_continuity_pct": r["classifier_only_route_continuity_pct"], "n_gaps_repaired": r["n_gaps_repaired"], "n_gaps_unrepairable": r["n_gaps_unrepairable"],
    }
    da = analyse_trip(base, tid, cfg.TUNED_MODEL_PATH)
    from feature_engineering.extract_features import extract_features_for_trip

    table = extract_features_for_trip(tid, base_dir=base)
    bundle = load_model_bundle(cfg.TUNED_MODEL_PATH)
    x = table[cfg.FEATURE_COLS].to_numpy()
    if bundle.get("scaler") is not None:
        x = bundle["scaler"].transform(x)
    table["prob"] = bundle["model"].predict_proba(x)[:, 1]
    table = table.sort_values(["trip_id", "obs_idx", "candidate_rank"], kind="stable").reset_index(drop=True)
    mats = {c: bs.cand_matrix(table, c) for c in ["candidate_arc_id", "prob", "perp_dist", "label_y", "arc_length", "dist_to_start", "dist_to_end"]}
    nodes = pd.read_csv(os.path.join(base, tid, f"{tid}.nodes"), sep=r"\s+", header=None, names=["lon", "lat"])
    _, ends, _, _, _ = load_trip_graph(tid, base)
    track = pd.read_csv(os.path.join(base, tid, f"{tid}.track"), sep=r"\s+", header=None, names=["lon", "lat", "t"])
    route = pd.read_csv(os.path.join(base, tid, f"{tid}.route"), sep=r"\s+", header=None, names=["a"])["a"].tolist()

    def seg(a):
        u, v = ends[a]
        return [[float(nodes.lat[u]), float(nodes.lon[u])], [float(nodes.lat[v]), float(nodes.lon[v])]]

    parsed = {
        "pred_flat": [p for a in r["repaired_route_arc_ids"] for p in seg(a)],
        "truth_flat": [p for a in route for p in seg(a)],
        "gps": [(float(track.lat[i]), float(track.lon[i]), i, float(track.t[i]), 0.0) for i in range(len(track))],
    }
    return {"base": Path(base), "tid": tid, "hv": hv, "da": da, "table": table, "mats": mats, "parsed": parsed, "result": r}


def test_candidate_check_accepts_the_generated_table_and_rejects_changes(toy_case):
    text, info = bs.check_candidates_against_raw(toy_case["tid"], toy_case["table"], toy_case["base"])
    assert "saved candidate table = project candidate_gen" in text and info["same_order"] == info["n_obs"]
    bad = toy_case["table"].copy()
    bad.loc[5, "perp_dist"] += 3.0
    with pytest.raises(Discrepancy, match="perp_dist"):
        bs.check_candidates_against_raw(toy_case["tid"], bad, toy_case["base"])
    bad = toy_case["table"].copy()
    bad.loc[bad.index[bad["label_y"] == 0][0], "label_y"] = 1
    with pytest.raises(Discrepancy, match="label_y"):
        bs.check_candidates_against_raw(toy_case["tid"], bad, toy_case["base"])


def test_full_rerun_on_a_synthetic_trip_reproduces_and_refuses_a_changed_number(toy_case):
    c = toy_case
    n = len(c["parsed"]["gps"])
    shown = [g[2] for g in c["parsed"]["gps"]]
    out = bs.build_full_stages(c["tid"], c["table"], c["mats"], c["parsed"], c["hv"], c["da"], c["base"], shown)
    assert list(out["stages"]) == ["nearest", "classifier", "hmm", "repair"]
    hmm, rep = out["stages"]["hmm"], out["stages"]["repair"]
    assert hmm["accuracy"] == pytest.approx(c["hv"]["hmm_pointwise_acc"], abs=5e-7) and hmm["code"] == rep["code"]
    assert hmm["n_wrong"] == c["da"]["wrong_points"] and hmm["n_wrong_runs"] == c["da"]["wrong_runs"]
    assert rep["n_gaps_repaired"] == c["hv"]["n_gaps_repaired"] and len(rep["at"]) == n
    assert set(out["source"]["raw_files_sha256"]) == set(bs.RAW_EXTENSIONS)
    assert all(ch["ok"] for ch in out["checks"]) and len(out["checks"]) >= 8
    # the published-file checks accept what the build produced ...
    doc = {"id": c["tid"], "stages": out["stages"], "nodes": {"lat": out["nodes"].lat, "lon": out["nodes"].lon}, "source": out["source"]}
    mats = c["mats"]
    twin = bs.twin_of_route_signature(mats)
    doc["inspector"] = bs.inspector_block(mats, twin, mats["prob"].argmax(1), shown, out["geo"])
    assert bs.verify_full(doc, {**c["hv"]}, {k: str(v) for k, v in c["da"].items()}, shown) == []
    # ... and a build whose saved number differs is refused
    for key, value in (("hmm_pointwise_acc", c["hv"]["hmm_pointwise_acc"] + 0.01), ("n_gaps_repaired", c["hv"]["n_gaps_repaired"] + 1), ("hmm_continuity_pct", 12.0)):
        with pytest.raises(Discrepancy, match="saved"):
            bs.build_full_stages(c["tid"], c["table"], c["mats"], c["parsed"], {**c["hv"], key: value}, c["da"], c["base"], shown)
    with pytest.raises(Discrepancy, match="saved map"):
        parsed = {**c["parsed"], "pred_flat": c["parsed"]["pred_flat"][:-2]}
        bs.build_full_stages(c["tid"], c["table"], c["mats"], parsed, c["hv"], c["da"], c["base"], shown)
    with pytest.raises(Discrepancy, match="wrong points"):
        bs.build_full_stages(c["tid"], c["table"], c["mats"], c["parsed"], c["hv"], {**c["da"], "wrong_points": c["da"]["wrong_points"] + 1}, c["base"], shown)


def test_check_mean_refuses_numbers_that_move_the_headline():
    docs = [{"stages": {"classifier": {"accuracy": 0.5}}}] * 10
    with pytest.raises(Discrepancy, match="classifier"):
        bs.check_mean(docs)


# ---------------------------------------------------------------- maintainer step: the real course files
RAW = os.environ.get(bs.STUDENT_DIR_ENV, "")


@pytest.mark.skipif(not RAW, reason=f"{bs.STUDENT_DIR_ENV} not set: the raw course files are not in the repository")
@pytest.mark.slow
def test_rebuild_from_the_raw_course_files_equals_the_committed_files():
    root = bs.student_dir_from_env(sorted(IDS_ALL()))
    assert root is not None
    files = bs.build_all(root)
    for rel, text in files.items():
        assert (ROOT / "web" / "api" / "data" / rel).read_text(encoding="utf-8") == text


def IDS_ALL() -> list[str]:  # noqa: N802
    return sorted(p.stem for p in STORY_DIR.glob("*.json"))
