"""
Single source of truth for paths, constants and the feature list (PathSnap).

Every script and the API import from here instead of hard-coding ``"Student folder/..."`` or
machine-specific paths. Nothing in this module reads secrets; the only environment variable
used is ``PATHSNAP_DATA_DIR`` (where the course dataset lives).

Dataset layout expected under the data root (this is the layout of the course ``Student folder/``)::

    <data root>/train/<trip_id>/<trip_id>.{track,nodes,arcs,route}
    <data root>/student_test/<trip_id>/...
    <data root>/evaluator_test/<trip_id>/...   (no .route needed on the client machine)
"""

from __future__ import annotations

import os
import re
from pathlib import Path

# --------------------------------------------------------------------------------------
# Paths
# --------------------------------------------------------------------------------------
REPO_ROOT: str = str(Path(__file__).resolve().parent)
RESULTS_DIR: str = os.path.join(REPO_ROOT, "results")
PLOTS_DIR: str = os.path.join(RESULTS_DIR, "plots")
MAPS_DIR: str = os.path.join(RESULTS_DIR, "maps")

TUNED_MODEL_PATH: str = os.path.join(RESULTS_DIR, "best_tuned_model.joblib")
BASELINE_MODEL_PATH: str = os.path.join(RESULTS_DIR, "best_model.joblib")
MODEL_MANIFEST_PATH: str = os.path.join(RESULTS_DIR, "model_checksums.sha256")
TRAIN_FEATURES_CSV: str = os.path.join(RESULTS_DIR, "train_features.csv")  # large, not committed
TEST_FEATURES_CSV: str = os.path.join(RESULTS_DIR, "test_features.csv")  # committed (student-test trips)

PARTITIONS: tuple[str, ...] = ("train", "student_test", "evaluator_test")
DATA_DIR_ENV: str = "PATHSNAP_DATA_DIR"

# --------------------------------------------------------------------------------------
# Constants (previously copy-pasted across modules)
# --------------------------------------------------------------------------------------
SEED: int = 42  # used for every sklearn / Optuna / sampling random_state

METERS_PER_DEG_LAT: float = 111139.0  # local equirectangular projection (see 04-design-decisions.md)
K_CANDIDATES: int = 10  # nearest road arcs kept per GPS point
HMM_SIGMA_M: float = 25.0  # emission: GPS noise scale in metres
HMM_BETA_M: float = 50.0  # transition: tolerance between graph distance and straight-line distance
GRAPH_SEARCH_CUTOFF_M: float = 400.0  # beyond this, two arcs count as disconnected

TRIP_ID_PATTERN = re.compile(r"^[0-9]{8}$")  # course trip folders are 8 digits, e.g. 00000007

FEATURE_COLS: list[str] = [
    "perp_dist",
    "proj_ratio",
    "heading_error",
    "heading_cos",
    "arc_length",
    "dist_to_start",
    "dist_to_end",
    "speed_mps",
    "delta_t",
    "candidate_rank",
    "dist_diff_endpoints",
    "traversal_time_est",
]


# --------------------------------------------------------------------------------------
# Dataset discovery
# --------------------------------------------------------------------------------------
def _looks_like_data_root(path: str) -> bool:
    return os.path.isdir(path) and any(os.path.isdir(os.path.join(path, p)) for p in PARTITIONS)


def find_data_root() -> str | None:
    """Returns the dataset root, or ``None`` when no dataset is present.

    Search order: ``$PATHSNAP_DATA_DIR``, ``<repo>/data``, ``<repo>/Student folder`` and the
    doubly-nested ``<repo>/Student folder/Student folder`` that appears when the course zip is
    extracted into a folder of the same name.
    """
    candidates = [
        os.environ.get(DATA_DIR_ENV, ""),
        os.path.join(REPO_ROOT, "data"),
        os.path.join(REPO_ROOT, "Student folder", "Student folder"),
        os.path.join(REPO_ROOT, "Student folder"),
    ]
    for path in candidates:
        if path and _looks_like_data_root(path):
            return path
    return None


def partition_dir(partition: str, data_root: str | None = None) -> str:
    """Folder holding the trips of one partition (may not exist when the data is missing)."""
    if partition not in PARTITIONS:
        raise ValueError(f"unknown partition {partition!r}; expected one of {PARTITIONS}")
    root = data_root or find_data_root() or os.path.join(REPO_ROOT, "Student folder")
    return os.path.join(root, partition)
