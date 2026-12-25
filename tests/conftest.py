"""Shared fixtures. Everything here is deterministic and runs without the course dataset."""

from __future__ import annotations

import os
import sys

import joblib
import pandas as pd
import pytest
from sklearn.ensemble import HistGradientBoostingClassifier

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

import pathsnap_config as cfg
import pathsnap_toy
from feature_engineering.extract_features import extract_features_for_trip

FIXTURES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures")


@pytest.fixture(scope="session")
def toy_root(tmp_path_factory) -> str:
    """Synthetic dataset (4 train, 2 student_test, 1 evaluator_test trips) in a temp dir."""
    root = str(tmp_path_factory.mktemp("toy_data"))
    pathsnap_toy.write_toy_dataset(root)
    return root


@pytest.fixture(scope="session")
def toy_features(toy_root) -> pd.DataFrame:
    """12-feature candidate table of the toy TRAIN trips."""
    base = os.path.join(toy_root, "train")
    frames = [extract_features_for_trip(t, base) for t in sorted(os.listdir(base))]
    return pd.concat(frames, ignore_index=True)


@pytest.fixture(scope="session")
def toy_model_path(toy_features, tmp_path_factory) -> str:
    """A tiny HistGradientBoosting classifier trained on the toy train trips (not the committed model)."""
    clf = HistGradientBoostingClassifier(max_iter=40, random_state=cfg.SEED)
    clf.fit(toy_features[cfg.FEATURE_COLS].values, toy_features["label_y"].values)
    path = str(tmp_path_factory.mktemp("toy_model") / "toy_model.joblib")
    joblib.dump({"model": clf, "scaler": None, "model_name": "toy_histgb"}, path)
    return path


@pytest.fixture(scope="session")
def real_features() -> pd.DataFrame:
    """First 100 GPS points (1,000 candidate rows) of real student-test trip 00000052, cut from results/test_features.csv."""
    return pd.read_csv(os.path.join(FIXTURES, "real_features_trip_00000052_first100.csv"), dtype={"trip_id": str})
