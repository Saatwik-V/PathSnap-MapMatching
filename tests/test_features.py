"""12-feature extraction (feature_engineering/extract_features.py): toy values by hand + committed real data."""

import numpy as np
import pandas as pd
import pytest

import pathsnap_config as cfg
from feature_engineering.extract_features import FEATURE_COLS, _point_kinematics, extract_features_for_trip
from tests.helpers import write_meter_trip


def test_feature_list_is_the_documented_twelve_in_order():
    assert len(FEATURE_COLS) == 12
    assert FEATURE_COLS == cfg.FEATURE_COLS
    assert FEATURE_COLS[0] == "perp_dist" and FEATURE_COLS[-1] == "traversal_time_est"
    assert len(set(FEATURE_COLS)) == 12


def test_kinematics_speed_and_delta_t_on_a_constant_speed_track():
    # 10 m per second along x for 4 points (equator, so 1 degree of longitude == 111139 m)
    m = cfg.METERS_PER_DEG_LAT
    track = pd.DataFrame({"lon": np.array([0, 10, 20, 30]) / m, "lat": [0.0] * 4, "time": [1.0, 2.0, 3.0, 4.0]})
    k = _point_kinematics(track)
    assert list(k.delta_t) == [0.0, 1.0, 1.0, 1.0]
    assert k.speed_mps.iloc[0] == 0.0  # first point has no predecessor
    assert k.speed_mps.iloc[1:].tolist() == pytest.approx([10.0] * 3, abs=1e-3)


def test_kinematics_edge_cases_zero_and_negative_time_steps():
    m = cfg.METERS_PER_DEG_LAT
    # point 2 repeats the timestamp of point 1 (dt=0); point 3 goes BACK in time (dt=-1)
    track = pd.DataFrame({"lon": np.array([0, 10, 20, 30]) / m, "lat": [0.0] * 4, "time": [1.0, 2.0, 2.0, 1.0]})
    k = _point_kinematics(track)
    assert k.delta_t.tolist() == [0.0, 1.0, 0.0, 0.0]  # negative steps are clipped to 0
    # speed divides by max(dt, 0.1): 10 m / 0.1 s = 100 m/s (a deliberate floor, not a real speed)
    assert k.speed_mps.iloc[2] == pytest.approx(100.0, abs=0.01)
    assert k.speed_mps.iloc[3] == pytest.approx(100.0, abs=0.01)


def test_extracted_features_on_a_hand_made_trip(tmp_path):
    nodes = [(0, 0), (100, 0)]
    arcs = [(0, 1), (1, 0)]
    track = [(10, 4, 1), (20, 4, 2), (30, 4, 3)]  # 10 m/s eastwards, 4 m north of the road
    write_meter_trip(str(tmp_path), "00000003", nodes, arcs, track, route=[0])
    df = extract_features_for_trip("00000003", str(tmp_path))
    assert list(df.columns) == ["trip_id", "obs_idx", "timestamp", "candidate_arc_id"] + FEATURE_COLS + ["label_y"]

    r = df[(df.obs_idx == 1) & (df.candidate_arc_id == 0)].iloc[0]
    assert r.perp_dist == pytest.approx(4.0, abs=0.01)
    assert r.speed_mps == pytest.approx(10.0, abs=0.01)
    assert r.delta_t == 1.0
    assert r.heading_error == pytest.approx(0.0, abs=0.01)
    assert r.heading_cos == pytest.approx(1.0, abs=1e-4)
    assert r.dist_to_start == pytest.approx(np.hypot(20, 4), abs=0.01)
    assert r.dist_to_end == pytest.approx(np.hypot(80, 4), abs=0.01)
    assert r.dist_diff_endpoints == pytest.approx(abs(np.hypot(20, 4) - np.hypot(80, 4)), abs=0.01)
    assert r.traversal_time_est == pytest.approx(100.0 / 10.0, abs=0.01)  # arc_length / speed
    twin = df[(df.obs_idx == 1) & (df.candidate_arc_id == 1)].iloc[0]
    assert twin.heading_cos == pytest.approx(-1.0, abs=1e-4)  # opposite direction


def test_traversal_time_uses_a_speed_floor_when_stationary(tmp_path):
    nodes = [(0, 0), (100, 0)]
    write_meter_trip(str(tmp_path), "00000004", nodes, [(0, 1)], [(50, 3, 1), (50, 3, 2), (50, 3, 3)], route=[0])
    df = extract_features_for_trip("00000004", str(tmp_path))
    r = df[df.obs_idx == 1].iloc[0]
    assert r.speed_mps == 0.0
    assert r.traversal_time_est == pytest.approx(100.0 / 0.5, abs=0.01)  # 100 m / floor of 0.5 m/s


# ---- the committed real data must obey the same formulas (guards the CSV the models were trained on) ----
def test_committed_real_features_are_internally_consistent(real_features):
    df = real_features
    assert list(df.columns) == ["trip_id", "obs_idx", "timestamp", "candidate_arc_id"] + FEATURE_COLS + ["label_y"]
    assert df[FEATURE_COLS].notna().all().all()
    assert np.allclose(df.heading_cos, np.cos(np.radians(df.heading_error)), atol=2e-4)
    assert np.allclose(df.dist_diff_endpoints, (df.dist_to_start - df.dist_to_end).abs(), atol=0.02)
    assert np.allclose(df.traversal_time_est, df.arc_length / df.speed_mps.clip(lower=0.5), rtol=2e-3, atol=0.02)
    assert df.proj_ratio.between(0, 1).all()
    assert df.heading_error.between(0, 180).all()
    assert df.groupby("obs_idx").size().eq(10).all()  # K = 10 candidates per GPS point
    assert (df.groupby("obs_idx").candidate_rank.apply(lambda s: sorted(s) == list(range(10)))).all()
