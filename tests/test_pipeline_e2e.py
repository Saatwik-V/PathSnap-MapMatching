"""End-to-end on the synthetic dataset: features -> classifier -> HMM/Viterbi -> repair. Plus determinism."""

import os

import numpy as np
import pandas as pd
import pytest
from sklearn.ensemble import HistGradientBoostingClassifier

import pathsnap_config as cfg
from feature_engineering.extract_features import build_dataset, extract_features_for_trip
from hmm_viterbi import viterbi as V
from scripts import check_partition_overlap as overlap

pytestmark = pytest.mark.slow


def test_candidate_table_for_toy_train_set(toy_features):
    assert toy_features.trip_id.nunique() == 4
    assert toy_features.groupby(["trip_id", "obs_idx"]).size().eq(cfg.K_CANDIDATES).all()
    pos = toy_features.groupby(["trip_id", "obs_idx"]).label_y.max()
    assert pos.mean() > 0.95  # almost every GPS point has a correct arc among its 10 candidates on a clean grid


def test_build_dataset_writes_csv_and_skips_nothing(toy_root, tmp_path):
    out = tmp_path / "f.csv"
    df = build_dataset(os.path.join(toy_root, "student_test"), str(out))
    assert out.exists() and len(df) == len(pd.read_csv(out))
    assert df.trip_id.nunique() == 2


def test_full_pipeline_beats_classifier_alone_on_toy_trip_and_is_connected(toy_root, toy_model_path):
    base = os.path.join(toy_root, "student_test")
    r = V.reconstruct_route("00000005", base_dir=base, model_path=toy_model_path)
    assert r["n_timesteps"] > 50
    assert r["pointwise_accuracy"] >= 0.85
    assert r["pointwise_accuracy"] >= r["classifier_only_pointwise_accuracy"] - 1e-9
    assert r["route_continuity_pct"] == 100.0
    assert len(r["repaired_route_arc_ids"]) >= len(set(r["predicted_arc_ids"])) - 1
    assert r["model_name"] == "toy_histgb"


def test_decoding_is_deterministic(toy_root, toy_model_path):
    base = os.path.join(toy_root, "student_test")
    a = V.reconstruct_route("00000006", base_dir=base, model_path=toy_model_path)
    b = V.reconstruct_route("00000006", base_dir=base, model_path=toy_model_path)
    assert a["predicted_arc_ids"] == b["predicted_arc_ids"] and a["best_log_prob"] == b["best_log_prob"]


def test_training_is_deterministic_given_the_seed(toy_features):
    X, y = toy_features[cfg.FEATURE_COLS].to_numpy(), toy_features.label_y.to_numpy()

    def fit():
        return HistGradientBoostingClassifier(max_iter=30, random_state=cfg.SEED).fit(X, y).predict_proba(X)[:, 1]

    assert np.array_equal(fit(), fit())


def test_feature_extraction_is_deterministic(toy_root):
    base = os.path.join(toy_root, "train")
    a = extract_features_for_trip("00000001", base)
    b = extract_features_for_trip("00000001", base)
    pd.testing.assert_frame_equal(a, b)


def test_toy_generator_is_reproducible_and_valid(tmp_path):
    import pathsnap_toy as toy

    t1, t2 = toy.make_trip("00000001", seed=3), toy.make_trip("00000001", seed=3)
    assert np.array_equal(t1.track, t2.track)
    assert not np.array_equal(t1.track, toy.make_trip("00000001", seed=4).track)
    # the ground-truth route is a connected walk on the road graph
    ends = {i: tuple(uv) for i, uv in enumerate(t1.arcs)}
    assert all(ends[a][1] == ends[b][0] for a, b in zip(t1.route[:-1], t1.route[1:]))


def test_partition_overlap_checker_finds_shared_trips_and_renamed_duplicates(toy_root, tmp_path):
    parts = overlap.partition_trips(toy_root)
    assert overlap.find_overlaps(parts) == []  # the generated toy dataset is clean
    import shutil

    shutil.copytree(toy_root, tmp_path / "d")
    shutil.copytree(tmp_path / "d" / "train" / "00000001", tmp_path / "d" / "student_test" / "00000001")  # same id in two partitions
    src = tmp_path / "d" / "train" / "00000002"
    dst = tmp_path / "d" / "evaluator_test" / "00000099"
    shutil.copytree(src, dst)
    os.rename(dst / "00000002.track", dst / "00000099.track")  # renamed duplicate of a train trip
    problems = overlap.find_overlaps(overlap.partition_trips(str(tmp_path / "d")))
    assert any("00000001 is in both train and student_test" in p for p in problems)
    assert any("identical .track" in p and "00000099" in p for p in problems)
