"""Trip-grouped splits: no GPS point of a trip may be on both sides of a split (leakage guard)."""

import numpy as np
import pytest
from sklearn.model_selection import GroupKFold

import model_training.splits as S


def groups_example():
    return np.repeat(["t1", "t2", "t3", "t4", "t5", "t6"], [50, 10, 30, 20, 40, 5])


def test_no_trip_is_on_both_sides_of_any_fold():
    g = groups_example()
    seen_val = []
    for tr, va in S.trip_grouped_splits(g, 3):
        assert set(g[tr]).isdisjoint(g[va])
        assert len(tr) + len(va) == len(g)
        seen_val.append(set(g[va]))
    assert set().union(*seen_val) == set(g)  # every trip is validated exactly once
    assert sum(len(v) for v in seen_val) == len(set(g))


def test_same_folds_as_plain_groupkfold():
    g = groups_example()
    ours = [(a.tolist(), b.tolist()) for a, b in S.trip_grouped_splits(g, 3)]
    ref = [(a.tolist(), b.tolist()) for a, b in GroupKFold(n_splits=3).split(np.zeros(len(g)), groups=g)]
    assert ours == ref  # the refactor did not change which rows are validated, so published CV numbers stay valid


def test_more_folds_than_trips_is_an_error():
    with pytest.raises(ValueError, match="distinct trips"):
        list(S.trip_grouped_splits(groups_example(), 7))


def test_guard_fires_if_a_splitter_ever_leaks(monkeypatch):
    """Sanity check that the guard bites: replace GroupKFold by a naive row-wise splitter and expect an AssertionError."""

    class RowWise:
        def __init__(self, n_splits):
            self.n = n_splits

        def split(self, X, y=None, groups=None):
            idx = np.arange(len(X))
            for k in range(self.n):
                va = idx[k :: self.n]  # interleaved rows: every trip lands in both sets
                yield np.setdiff1d(idx, va), va

    monkeypatch.setattr(S, "GroupKFold", RowWise)
    with pytest.raises(AssertionError, match="leakage"):
        list(S.trip_grouped_splits(groups_example(), 3))


def test_real_committed_student_test_features_split_cleanly():
    import pandas as pd

    import pathsnap_config as cfg

    trips = pd.read_csv(cfg.TEST_FEATURES_CSV, usecols=["trip_id"], dtype={"trip_id": str}).trip_id.to_numpy()
    assert len(np.unique(trips)) == 10
    for tr, va in S.trip_grouped_splits(trips, 5):
        assert set(trips[tr]).isdisjoint(trips[va])
