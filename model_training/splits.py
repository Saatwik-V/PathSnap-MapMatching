"""
Trip-grouped cross-validation splits with a built-in leakage guard.

GPS points of one trip are strongly correlated (same road, same driver, same noise). If some points of a
trip are in the training fold and others in the validation fold, the validation score is inflated. So every
split in this project is grouped by ``trip_id``. ``trip_grouped_splits`` wraps sklearn's ``GroupKFold`` and
raises if a trip ever appears on both sides, so a future refactor cannot silently break the rule.
"""

from __future__ import annotations

from collections.abc import Iterator

import numpy as np
from sklearn.model_selection import GroupKFold


def trip_grouped_splits(groups, n_splits: int) -> Iterator[tuple[np.ndarray, np.ndarray]]:
    """Yields (train_idx, val_idx) with no trip shared between the two index sets.

    ``groups`` is the per-row trip id. ``n_splits`` must not exceed the number of distinct trips.
    """
    groups = np.asarray(groups)
    n_trips = len(np.unique(groups))
    if n_splits > n_trips:
        raise ValueError(f"n_splits={n_splits} but only {n_trips} distinct trips")
    dummy = np.zeros(len(groups))
    for train_idx, val_idx in GroupKFold(n_splits=n_splits).split(dummy, groups=groups):
        shared = set(groups[train_idx]) & set(groups[val_idx])
        if shared:
            raise AssertionError(f"leakage: trips {sorted(shared)[:5]} appear in both train and validation folds")
        yield train_idx, val_idx
