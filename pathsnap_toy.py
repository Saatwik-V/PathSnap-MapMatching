"""
Synthetic toy dataset generator for PathSnap (tests, API smoke runs, demos without the course data).

IMPORTANT: everything produced here is SYNTHETIC. It is not the course dataset and must never be
reported as a result. It exists so the pipeline (candidate generation -> features -> classifier ->
HMM/Viterbi -> repair -> API) can be executed and tested on any machine.

The on-disk format matches the course data exactly:
    <root>/<partition>/<trip_id>/<trip_id>.track   "lon lat timestamp"  (no header, whitespace separated)
                                  <trip_id>.nodes   "lon lat"            (row index = node id)
                                  <trip_id>.arcs    "from_node to_node"  (row index = arc id)
                                  <trip_id>.route   one arc id per line  (ground truth, in travel order)

The road network is a rectangular grid of two-way streets (every street = two directed arcs, which
mirrors the "two sides of a street are almost identical segments" issue of the real data).
"""

from __future__ import annotations

import math
import os
from dataclasses import dataclass

import numpy as np

METERS_PER_DEG_LAT = 111139.0  # same constant as data_processing/candidate_gen.py
TOY_LAT0, TOY_LON0 = 12.9700, 77.5900  # arbitrary point (Bengaluru) - the data is synthetic anyway


@dataclass
class ToyTrip:
    trip_id: str
    nodes: np.ndarray  # (N, 2) lon, lat
    arcs: np.ndarray  # (M, 2) from_node, to_node
    route: list[int]  # ground-truth arc ids in travel order
    track: np.ndarray  # (T, 3) lon, lat, timestamp
    arc_of: dict[tuple[int, int], int]


def build_grid(rows: int = 6, cols: int = 8, spacing_m: float = 120.0, lat0: float = TOY_LAT0, lon0: float = TOY_LON0):
    """Grid of rows*cols nodes (row-major ids). Returns (nodes, arcs, arc_of); every street gives 2 arcs."""
    lon_m = METERS_PER_DEG_LAT * math.cos(math.radians(lat0))
    nodes = np.array(
        [[lon0 + c * spacing_m / lon_m, lat0 + r * spacing_m / METERS_PER_DEG_LAT] for r in range(rows) for c in range(cols)]
    )
    arcs: list[tuple[int, int]] = []
    for r in range(rows):
        for c in range(cols):
            n = r * cols + c
            if c + 1 < cols:
                arcs += [(n, n + 1), (n + 1, n)]
            if r + 1 < rows:
                arcs += [(n, n + cols), (n + cols, n)]
    arc_of = {uv: i for i, uv in enumerate(arcs)}
    return nodes, np.array(arcs), arc_of


def make_trip(
    trip_id: str = "00000001",
    seed: int = 0,
    noise_m: float = 6.0,
    speed_mps: float = 10.0,
    node_path: tuple[int, ...] | None = None,
    rows: int = 6,
    cols: int = 8,
) -> ToyTrip:
    """A vehicle drives `node_path` at constant speed; GPS = true position + Gaussian noise, 1 Hz."""
    nodes, arcs, arc_of = build_grid(rows, cols)
    if node_path is None:  # east along row 1, then north, then east again (two turns)
        node_path = (
            cols + 0, cols + 1, cols + 2, cols + 3, cols + 4,
            2 * cols + 4, 3 * cols + 4, 4 * cols + 4,
            4 * cols + 5, 4 * cols + 6,
        )  # fmt: skip
    route = [arc_of[(a, b)] for a, b in zip(node_path[:-1], node_path[1:], strict=True)]

    lon_m = METERS_PER_DEG_LAT * math.cos(math.radians(TOY_LAT0))
    xy = np.column_stack([(nodes[:, 0] - TOY_LON0) * lon_m, (nodes[:, 1] - TOY_LAT0) * METERS_PER_DEG_LAT])
    pts = xy[list(node_path)]
    seg_len = np.hypot(*np.diff(pts, axis=0).T)
    cum = np.concatenate([[0.0], np.cumsum(seg_len)])
    rng = np.random.default_rng(seed)  # deterministic noise
    times = np.arange(0.0, cum[-1], speed_mps)  # one fix per second => spacing = speed_mps metres
    x = np.interp(times, cum, pts[:, 0]) + rng.normal(0, noise_m, len(times))
    y = np.interp(times, cum, pts[:, 1]) + rng.normal(0, noise_m, len(times))
    track = np.column_stack([TOY_LON0 + x / lon_m, TOY_LAT0 + y / METERS_PER_DEG_LAT, np.arange(1, len(times) + 1, dtype=float)])
    return ToyTrip(trip_id, nodes, arcs, route, track, arc_of)


def write_trip(trip: ToyTrip, partition_dir: str, write_route: bool = True) -> str:
    """Writes the four files of one trip under <partition_dir>/<trip_id>/ and returns that folder."""
    folder = os.path.join(partition_dir, trip.trip_id)
    os.makedirs(folder, exist_ok=True)
    tid = trip.trip_id
    np.savetxt(os.path.join(folder, f"{tid}.track"), trip.track, fmt=["%.7f", "%.7f", "%.1f"])
    np.savetxt(os.path.join(folder, f"{tid}.nodes"), trip.nodes, fmt="%.7f")
    np.savetxt(os.path.join(folder, f"{tid}.arcs"), trip.arcs, fmt="%d")
    if write_route:
        np.savetxt(os.path.join(folder, f"{tid}.route"), np.array(trip.route), fmt="%d")
    return folder


def write_toy_dataset(root: str, n_train: int = 4, n_student: int = 2, n_evaluator: int = 1, seed: int = 0) -> dict[str, list[str]]:
    """Creates <root>/{train,student_test,evaluator_test}/ with a few synthetic trips each."""
    layout = {"train": n_train, "student_test": n_student, "evaluator_test": n_evaluator}
    paths_by_partition = {
        0: None,
        1: (8, 9, 10, 11, 12, 20, 28, 36, 37, 38),
        2: (16, 17, 18, 19, 20, 21, 29, 37, 45),
        3: (40, 41, 42, 34, 26, 18, 10, 11, 12, 13),
    }
    made: dict[str, list[str]] = {}
    counter = 0
    for part, n in layout.items():
        ids = []
        for i in range(n):
            counter += 1
            tid = f"{counter:08d}"
            trip = make_trip(tid, seed=seed + counter, node_path=paths_by_partition[i % 4])
            write_trip(trip, os.path.join(root, part), write_route=True)
            ids.append(tid)
        made[part] = ids
    return made


if __name__ == "__main__":
    import argparse

    ap = argparse.ArgumentParser(description="Write a SYNTHETIC toy dataset (for tests and smoke runs only).")
    ap.add_argument("--out", default="data/toy", help="output root (default: data/toy, git-ignored)")
    a = ap.parse_args()
    print(write_toy_dataset(a.out))
    print(f"Wrote synthetic toy dataset to {a.out}. It is NOT the course data; never quote results from it.")
