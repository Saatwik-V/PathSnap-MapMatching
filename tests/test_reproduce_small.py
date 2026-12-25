"""The dataset-free reproduction and the README number check, run as tests."""

import pytest

from scripts import reproduce_small
from scripts import verify_headline_numbers as vh

pytestmark = pytest.mark.slow


def test_readme_headline_numbers_match_saved_results():
    v = vh.compute()
    for desc, _readme, actual, expected, tol in vh.checks(v):
        assert abs(actual - expected) <= tol, f"{desc}: {actual} vs {expected}"
    assert v["hmm_gain_trips_improved"] == 10 and v["n_student_trips"] == 10
    assert v["hmm_acc_ci"][0] < v["hmm_acc"] < v["hmm_acc_ci"][1]


def test_bootstrap_ci_is_seeded_and_brackets_the_mean():
    import numpy as np

    x = np.array([1.0, 2.0, 3.0, 4.0, 5.0])
    assert vh.bootstrap_ci(x) == vh.bootstrap_ci(x)
    lo, hi = vh.bootstrap_ci(x)
    assert lo < 3.0 < hi and lo >= 1.0 and hi <= 5.0


def test_reproduce_small_passes_end_to_end(capsys):
    assert reproduce_small.main() == 0
    out = capsys.readouterr().out
    assert "ALL CHECKS PASSED" in out and "FAIL" not in out
