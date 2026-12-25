"""Smoke tests: the training and tuning scripts run end to end on the SYNTHETIC toy features (tiny, seconds).

These prove the scripts execute and write their outputs; the numbers they print on toy data mean nothing."""

import json
import os
import shutil

import joblib
import pandas as pd
import pytest

import pathsnap_config as cfg
from feature_engineering.extract_features import build_dataset

pytestmark = pytest.mark.slow


@pytest.fixture(scope="module")
def workdir(toy_root, tmp_path_factory):
    d = tmp_path_factory.mktemp("train_out")
    build_dataset(os.path.join(toy_root, "train"), str(d / "train_features.csv"))
    build_dataset(os.path.join(toy_root, "student_test"), str(d / "test_features.csv"))
    return d


def test_five_model_study_writes_table_champion_and_plots(workdir):
    from model_training.train_5_models import run_5_model_study

    run_5_model_study(csv_path=str(workdir / "train_features.csv"), output_dir=str(workdir), plot_dir=str(workdir / "plots"),
                      student_test_dir=str(workdir / "no-such-dir"))
    table = pd.read_csv(workdir / "five_model_comparison.csv")
    assert len(table) == 5 and set(table["Algorithm Family"]) >= {"Boosting", "Neural Network", "Instance-based"}
    bundle = joblib.load(workdir / "best_model.joblib")
    assert {"model", "scaler", "model_name"} <= set(bundle)
    assert (workdir / "plots" / "model_macro_f1_comparison.png").exists()


def test_optuna_tuning_runs_with_a_fixed_seed(workdir):
    from hyperparameter_optimisation.tune_optuna import run_optuna_study

    def run(out):
        out.mkdir()
        for f in ("train_features.csv", "test_features.csv", "five_model_comparison.csv"):
            shutil.copy(workdir / f, out / f)
        run_optuna_study(csv_path=str(out / "train_features.csv"), output_dir=str(out), n_trials=3, n_splits=3)
        return json.load(open(out / "optuna_best_params.json")), pd.read_csv(out / "optuna_trials.csv")

    a_params, a_trials = run(workdir / "run_a")
    b_params, b_trials = run(workdir / "run_b")
    assert a_params["best_params"] == b_params["best_params"]  # TPESampler(seed=42): same search, same winner
    assert a_trials.shape == (3, 8) and a_trials.cv_macro_f1.tolist() == b_trials.cv_macro_f1.tolist()
    assert (workdir / "run_a" / "best_tuned_model.joblib").exists() and (workdir / "run_a" / "tuned_vs_untuned.csv").exists()


def test_scripts_do_not_hardcode_the_course_dataset_path():
    offenders = []
    for root, _dirs, files in os.walk(cfg.REPO_ROOT):
        if any(skip in root for skip in (".git", ".venv", "tests", "build", "__pycache__", "docs")):
            continue
        for f in files:
            if f.endswith(".py"):
                txt = open(os.path.join(root, f)).read()
                if 'default="Student folder' in txt or '= "Student folder' in txt:
                    offenders.append(os.path.join(root, f))
    assert offenders == []
