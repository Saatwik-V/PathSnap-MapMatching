"""
PathSnap Utility Module (api/utils.py)
Author: Vikas Aihole (FastAPI Backend & Deployment Lead)

Provides core utilities for:
- Dataset discovery and loading (.track, .nodes, .arcs, .route)
- Local metric projections (WGS84 -> meters)
- Spatial candidate generation and feature extraction
- Trajectory reconstruction (Model scoring + HMM/Viterbi DP)
- Server-side evaluation metrics (Top-1 Accuracy, Route Continuity %, Macro F1)
"""

import glob
import logging
import os
import sys
from typing import Any

import numpy as np
import pandas as pd

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if REPO_ROOT not in sys.path:
    sys.path.insert(0, REPO_ROOT)

import pathsnap_config as cfg
from hmm_viterbi.viterbi import route_continuity_pct as _strict_continuity_pct

logger = logging.getLogger("pathsnap_api")

# Earth radius in meters
EARTH_RADIUS = 6371000.0


class PipelineError(ValueError):
    """The trip exists but cannot be processed (e.g. it has no GPS points or no road network)."""


def is_valid_trip_id(trip_id: str) -> bool:
    """Trip folders are 8 digits (e.g. ``00000007``). Anything else is rejected before touching the disk."""
    return isinstance(trip_id, str) and bool(cfg.TRIP_ID_PATTERN.match(trip_id))


def find_dataset_root() -> str:
    """
    Locates the dataset root directory containing 'train', 'student_test', and/or
    'evaluator_test' trip folders (see pathsnap_config.find_data_root for the search order).
    Falls back to the repository root when nothing is found, so callers get an empty trip list
    instead of an exception.
    """
    return cfg.find_data_root() or REPO_ROOT


def list_available_trips(data_root: str | None = None) -> list[str]:
    """
    Returns sorted list of 8-digit test trip IDs.

    'evaluator_test' is checked first: per the official Dataset Exploration / Assessment
    policy docs, it is the final-evaluation-only partition and -- once present on Laptop 1
    for the live demo -- is what the API and UI must actually serve. 'student_test' (our
    own development-stage partition, used throughout this repo's offline experiments) is
    the fallback so local dev/testing keeps working when 'evaluator_test' isn't deployed.
    """
    if data_root is None:
        data_root = find_dataset_root()

    search_dirs = [
        os.path.join(data_root, "evaluator_test"),
        os.path.join(data_root, "student_test"),
        data_root,
        os.path.join(data_root, "train"),
    ]

    trips: list[str] = []
    for d in search_dirs:
        if os.path.isdir(d):
            subdirs = [os.path.basename(p) for p in glob.glob(os.path.join(d, "*")) if os.path.isdir(p)]
            valid = [s for s in subdirs if is_valid_trip_id(s)]
            if valid:
                trips = sorted(valid)
                break

    return trips


def find_trip_folder(trip_id: str, data_root: str | None = None) -> str:
    """
    Finds the directory containing the trip files for a given trip_id.
    'evaluator_test' is checked first for the same reason as in list_available_trips.

    Raises ValueError for a malformed id (so a crafted id can never escape the data root) and
    FileNotFoundError when no partition has that trip.
    """
    if not is_valid_trip_id(trip_id):
        raise ValueError("trip_id must be exactly 8 digits")
    if data_root is None:
        data_root = find_dataset_root()

    candidates = [
        os.path.join(data_root, "evaluator_test", trip_id),
        os.path.join(data_root, "student_test", trip_id),
        os.path.join(data_root, trip_id),
        os.path.join(data_root, "train", trip_id),
    ]
    for path in candidates:
        if os.path.isdir(path):
            return path

    raise FileNotFoundError(f"trip {trip_id} not found in any partition")


def load_trip_data(trip_id: str, data_root: str | None = None) -> dict[str, Any]:
    """
    Loads raw trip data:
    - .track: [lon, lat, timestamp]
    - .nodes: [lon, lat] (0-based row index = node_id)
    - .arcs:  [from_node, to_node] (0-based row index = arc_id)
    - .route: [arc_id] (ground truth sequence)
    """
    folder = find_trip_folder(trip_id, data_root)

    track_file = os.path.join(folder, f"{trip_id}.track")
    nodes_file = os.path.join(folder, f"{trip_id}.nodes")
    arcs_file = os.path.join(folder, f"{trip_id}.arcs")
    route_file = os.path.join(folder, f"{trip_id}.route")

    for label, path in (("track", track_file), ("nodes", nodes_file), ("arcs", arcs_file)):
        if not os.path.exists(path):
            raise FileNotFoundError(f"{label} file missing for trip {trip_id}")

    try:
        track_df = pd.read_csv(track_file, sep=r"\s+", header=None, names=["lon", "lat", "timestamp"])
        nodes_df = pd.read_csv(nodes_file, sep=r"\s+", header=None, names=["lon", "lat"])
        arcs_df = pd.read_csv(arcs_file, sep=r"\s+", header=None, names=["from_node", "to_node"])
        route_arcs: list[int] = []
        if os.path.exists(route_file):
            route_arcs = pd.read_csv(route_file, header=None, names=["arc_id"])["arc_id"].tolist()
    except (pd.errors.EmptyDataError, pd.errors.ParserError, ValueError) as exc:
        raise PipelineError(f"trip {trip_id} has empty or malformed data files") from exc
    nodes_df["node_id"] = np.arange(len(nodes_df))
    arcs_df["arc_id"] = np.arange(len(arcs_df))

    return {
        "trip_id": trip_id,
        "track": track_df,
        "nodes": nodes_df,
        "arcs": arcs_df,
        "route": route_arcs,
    }


def _collapse_repeats(arcs: list[int]) -> list[int]:
    out: list[int] = []
    for a in arcs:
        if not out or a != out[-1]:
            out.append(a)
    return out


def compute_route_continuity(predicted_arcs: list[int], arcs_df: pd.DataFrame) -> float:
    """
    Route Continuity % (STRICT, the definition used by the README and the report):
    percentage of consecutive predicted arcs where the first arc's end node equals the next arc's start
    node, i.e. you could really drive from one to the next. Repeats of the same arc are collapsed first.

    This is the same rule as ``hmm_viterbi.viterbi.route_continuity_pct``. An older version of this
    function counted two arcs as connected when they shared ANY node, which also accepts driving a street
    and then its opposite-direction twin; that rule survives as ``compute_route_continuity_undirected``.
    """
    collapsed = _collapse_repeats(list(predicted_arcs))
    if len(collapsed) <= 1:
        return 100.0
    endpoints = _arc_endpoint_map(arcs_df)
    return round(_strict_continuity_pct(collapsed, endpoints), 2)


def compute_route_continuity_undirected(predicted_arcs: list[int], arcs_df: pd.DataFrame) -> float:
    """LEGACY looser continuity: consecutive arcs count as connected if they share at least one node
    (direction ignored). Always >= the strict value. Kept only so old numbers can be compared."""
    collapsed = _collapse_repeats(list(predicted_arcs))
    if len(collapsed) <= 1:
        return 100.0
    endpoints = _arc_endpoint_map(arcs_df)
    connected = sum(
        1 for a, b in zip(collapsed[:-1], collapsed[1:], strict=True) if set(endpoints.get(a, ())) & set(endpoints.get(b, ()))
    )
    return round(connected / (len(collapsed) - 1) * 100.0, 2)


def _arc_endpoint_map(arcs_df: pd.DataFrame) -> dict[int, tuple[int, int]]:
    """arc_id -> (from_node, to_node), built from arrays (not iterrows: real trips have 100k+ arcs)."""
    ids = arcs_df["arc_id"].to_numpy(dtype=np.int64)
    u = arcs_df["from_node"].to_numpy(dtype=np.int64)
    v = arcs_df["to_node"].to_numpy(dtype=np.int64)
    return {int(a): (int(x), int(y)) for a, x, y in zip(ids, u, v, strict=True)}


def compute_ground_truth_metrics(
    point_predicted_arcs: list[int],
    reference_route_arcs: list[int],
    track_df: pd.DataFrame | None = None,
    nodes_df: pd.DataFrame | None = None,
    arcs_df: pd.DataFrame | None = None,
) -> dict[str, float | str]:
    """
    Server-side scores against the hidden reference route.

    * ``top1_accuracy``: share of GPS points whose predicted arc is ANY arc of the reference route
      (arc-set membership; it does not check that the arc is used at the right moment).
    * ``precision`` / ``recall`` / ``macro_f1``: overlap between the SET of predicted arcs and the SET of
      reference arcs. Despite the name, ``macro_f1`` is therefore a set-overlap F1, not the classifier's
      macro F1 from the training tables. Names are kept because the Streamlit UI and saved JSON use them.

    The last three arguments are accepted for backward compatibility and not used.
    """
    if not reference_route_arcs:
        return {
            "top1_accuracy": 0.0,
            "macro_f1": 0.0,
            "precision": 0.0,
            "recall": 0.0,
            "note": "No ground truth route supplied for this trip",
        }

    gt_arc_set = set(reference_route_arcs)

    correct_points = sum(1 for arc in point_predicted_arcs if arc in gt_arc_set)
    total_points = len(point_predicted_arcs)
    top1_accuracy = (correct_points / total_points) if total_points > 0 else 0.0

    pred_arc_set = set(point_predicted_arcs)
    intersection = pred_arc_set.intersection(gt_arc_set)
    precision = (len(intersection) / len(pred_arc_set)) if pred_arc_set else 0.0
    recall = (len(intersection) / len(gt_arc_set)) if gt_arc_set else 0.0

    if (precision + recall) > 0:
        macro_f1 = 2 * (precision * recall) / (precision + recall)
    else:
        macro_f1 = 0.0

    return {
        "top1_accuracy": round(top1_accuracy, 4),
        "macro_f1": round(macro_f1, 4),
        "precision": round(precision, 4),
        "recall": round(recall, 4),
    }


def reconstruct_route_pipeline(
    trip_id: str,
    track_df: pd.DataFrame | None = None,
    nodes_df: pd.DataFrame | None = None,
    arcs_df: pd.DataFrame | None = None,
    model_path: str | None = None,
) -> tuple[list[int], list[int]]:
    """
    Delegates to the canonical hmm_viterbi.viterbi pipeline (12-feature candidate
    generation via feature_engineering.extract_features + classifier scoring +
    HMM/Viterbi decoding), so the API serves predictions from the exact same code
    path used for training and offline evaluation.

    Returns ``(per_point_arcs, connected_route_arcs)``: one arc per GPS point, and the de-duplicated
    connected route with gap-repair bridge arcs spliced in. The DataFrame arguments are accepted for
    backward compatibility; the decoder re-reads the trip files itself.

    Raises PipelineError when the trip cannot be processed (e.g. no candidates).
    """
    from hmm_viterbi.viterbi import reconstruct_route as _reconstruct_route

    base_dir = os.path.dirname(find_trip_folder(trip_id))
    resolved_model_path = model_path or cfg.TUNED_MODEL_PATH

    result = _reconstruct_route(trip_id, base_dir=base_dir, model_path=resolved_model_path)
    if "error" in result:
        logger.warning("Route reconstruction failed for trip %s: %s", trip_id, result["error"])
        raise PipelineError(f"trip {trip_id} could not be processed: {result['error']}")

    # Cast to native Python int: FastAPI's jsonable_encoder cannot serialize numpy.int64
    # inside a plain list, and the underlying candidate/arc ids are numpy ints throughout
    # the hmm_viterbi / pandas pipeline.
    point_predictions = [int(a) for a in result["predicted_arc_ids"]]
    # Connected route = per-timestep decode with deterministic gap-repair bridge arcs
    # spliced in (hmm_viterbi.repair_route_gaps); used for continuity and map drawing.
    connected = [int(a) for a in result.get("repaired_route_arc_ids", point_predictions)]
    return point_predictions, _collapse_repeats(connected)


def get_route_coordinates(arc_ids: list[int], arcs_df: pd.DataFrame, nodes_df: pd.DataFrame) -> list[list[float]]:
    """
    Resolves a list of arc_ids to a list of [lat, lon] coordinates for Folium polyline rendering.
    Unknown arc ids are skipped.
    """
    lat = nodes_df["lat"].to_numpy(dtype=float)
    lon = nodes_df["lon"].to_numpy(dtype=float)
    endpoints = _arc_endpoint_map(arcs_df)

    coords: list[list[float]] = []
    for arc_id in arc_ids:
        if arc_id not in endpoints:
            continue
        u, v = endpoints[arc_id]
        if 0 <= u < len(lat) and 0 <= v < len(lat):
            u_pt = [float(lat[u]), float(lon[u])]
            if not coords or coords[-1] != u_pt:
                coords.append(u_pt)
            coords.append([float(lat[v]), float(lon[v])])

    return coords
