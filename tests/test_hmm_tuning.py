"""HMM parameter sweep (hmm_viterbi/tune_hmm_params.py): selection rule and edge cases."""

import os

import pandas as pd
import pytest

from hmm_viterbi import tune_hmm_params as T


def fake_result(acc, cont_pre, cont, repaired=3, unrep=1):
    return {
        "pointwise_accuracy": acc,
        "pre_repair_route_continuity_pct": cont_pre,
        "route_continuity_pct": cont,
        "n_gaps_repaired": repaired,
        "n_gaps_unrepairable": unrep,
    }


@pytest.fixture()
def two_trip_dir(tmp_path):
    for t in ("00000001", "00000002"):
        (tmp_path / t).mkdir()
    return str(tmp_path)


def patch_pipeline(monkeypatch, table):
    """table[(sigma, beta)] -> (acc, cont). Contexts are stubs; decode returns the table values."""
    monkeypatch.setattr(T, "prepare_trip_context", lambda trip, base, model: {"trip_id": trip})
    monkeypatch.setattr(T, "decode_viterbi", lambda ctx, sigma, beta: fake_result(*table[(sigma, beta)]))


def test_sweep_ranks_by_accuracy_first_then_by_continuity(monkeypatch, two_trip_dir, tmp_path):
    table = {
        (5.0, 25.0): (0.88, 90.0, 99.9),  # best continuity but lower accuracy: must NOT win
        (5.0, 50.0): (0.89, 90.0, 98.0),  # tie on accuracy ...
        (10.0, 25.0): (0.89, 90.0, 99.0),  # ... higher continuity: wins the tie
        (10.0, 50.0): (0.85, 90.0, 99.0),
    }
    patch_pipeline(monkeypatch, table)
    out = tmp_path / "sweep.csv"
    df = T.sweep(two_trip_dir, "ignored.joblib", str(out), sigmas=[5.0, 10.0], betas=[25.0, 50.0])
    assert list(zip(df.sigma, df.beta))[:2] == [(10.0, 25.0), (5.0, 50.0)]
    assert list(zip(df.sigma, df.beta))[-1] == (10.0, 50.0)
    saved = pd.read_csv(out)
    assert len(saved) == 4 and saved.iloc[0].sigma == 10.0
    assert set(saved.columns) >= {"sigma", "beta", "mean_pointwise_acc", "mean_repaired_continuity", "gaps_repaired", "gaps_unrepairable"}


def test_sweep_means_are_over_trips_and_gap_counts_are_summed(monkeypatch, two_trip_dir, tmp_path):
    answers = iter([fake_result(0.80, 50, 90, 2, 1), fake_result(0.90, 70, 100, 4, 0)])
    monkeypatch.setattr(T, "prepare_trip_context", lambda trip, base, model: {"trip_id": trip})
    monkeypatch.setattr(T, "decode_viterbi", lambda ctx, sigma, beta: next(answers))
    df = T.sweep(two_trip_dir, "x", str(tmp_path / "o.csv"), sigmas=[25.0], betas=[50.0])
    row = df.iloc[0]
    assert row.mean_pointwise_acc == pytest.approx(0.85)
    assert row.mean_pre_repair_continuity == pytest.approx(60.0)
    assert row.mean_repaired_continuity == pytest.approx(95.0)
    assert row.gaps_repaired == 6 and row.gaps_unrepairable == 1


def test_sweep_skips_trips_that_produced_no_candidates(monkeypatch, two_trip_dir, tmp_path):
    def ctx(trip, base, model):
        return {"trip_id": trip, "error": "no candidates generated"} if trip == "00000001" else {"trip_id": trip}

    seen = []
    monkeypatch.setattr(T, "prepare_trip_context", ctx)
    monkeypatch.setattr(T, "decode_viterbi", lambda c, sigma, beta: seen.append(c["trip_id"]) or fake_result(0.9, 90, 99))
    T.sweep(two_trip_dir, "x", str(tmp_path / "o.csv"), sigmas=[25.0], betas=[50.0])
    assert seen == ["00000002"]


def test_sweep_with_no_usable_trip_raises_instead_of_dividing_by_zero(monkeypatch, tmp_path):
    empty = tmp_path / "empty"
    empty.mkdir()
    with pytest.raises(ValueError, match="no usable trips"):
        T.sweep(str(empty), "x", str(tmp_path / "o.csv"), sigmas=[25.0], betas=[50.0])
    (empty / "00000009").mkdir()
    monkeypatch.setattr(T, "prepare_trip_context", lambda *a: {"trip_id": "00000009", "error": "no candidates generated"})
    with pytest.raises(ValueError, match="no usable trips"):
        T.sweep(str(empty), "x", str(tmp_path / "o.csv"), sigmas=[25.0], betas=[50.0])


def test_sweep_ignores_stray_files_next_to_trip_folders(monkeypatch, two_trip_dir, tmp_path):
    open(os.path.join(two_trip_dir, ".DS_Store"), "w").close()
    patch_pipeline(monkeypatch, {(25.0, 50.0): (0.9, 90, 99)})
    df = T.sweep(two_trip_dir, "x", str(tmp_path / "o.csv"), sigmas=[25.0], betas=[50.0])
    assert len(df) == 1


def test_default_grid_contains_the_shipped_setting():
    assert 25.0 in T.SIGMAS and 50.0 in T.BETAS  # the production (sigma, beta) is inside the searched grid


def test_real_sweep_csv_picks_the_documented_setting_by_the_documented_rule():
    """The committed sweep result obeys the rule in the module docstring and the winner is the shipped (25, 50)."""
    import pathsnap_config as cfg

    df = pd.read_csv(os.path.join(cfg.RESULTS_DIR, "hmm_param_sweep.csv"))
    ranked = df.sort_values(["mean_pointwise_acc", "mean_repaired_continuity"], ascending=False).reset_index(drop=True)
    assert (ranked.iloc[0].sigma, ranked.iloc[0].beta) == (cfg.HMM_SIGMA_M, cfg.HMM_BETA_M)
    assert df.shape[0] == len(T.SIGMAS) * len(T.BETAS)


@pytest.mark.slow
def test_sweep_runs_for_real_on_the_toy_dataset(toy_root, toy_model_path, tmp_path):
    df = T.sweep(os.path.join(toy_root, "student_test"), toy_model_path, str(tmp_path / "sweep.csv"), sigmas=[10.0, 25.0], betas=[50.0, 100.0])
    assert len(df) == 4
    assert df.mean_pointwise_acc.between(0, 1).all()
    assert df.mean_pointwise_acc.is_monotonic_decreasing
