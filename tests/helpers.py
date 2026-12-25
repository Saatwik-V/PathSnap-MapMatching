"""Tiny helpers to write hand-made trips whose geometry can be checked with pencil and paper."""

from __future__ import annotations

import os

import numpy as np

import pathsnap_config as cfg

M = cfg.METERS_PER_DEG_LAT  # metres per degree of latitude; at latitude ~0 a degree of longitude is the same length


def write_meter_trip(folder: str, trip_id: str, nodes_m, arcs, track_m, route=None) -> str:
    """Writes a trip whose coordinates are given in METRES (x east, y north) near lat=0, lon=0.

    Near the equator cos(lat) = 1, so metres convert to degrees with one constant and the pipeline's
    projection gives back (almost exactly) the metre coordinates we typed in.
    ``track_m`` rows are (x, y, t).
    """
    tdir = os.path.join(folder, trip_id)
    os.makedirs(tdir, exist_ok=True)
    nodes_m = np.asarray(nodes_m, dtype=float)
    track_m = np.asarray(track_m, dtype=float)
    np.savetxt(os.path.join(tdir, f"{trip_id}.nodes"), nodes_m / M, fmt="%.10f")
    np.savetxt(os.path.join(tdir, f"{trip_id}.arcs"), np.asarray(arcs, dtype=int), fmt="%d")
    np.savetxt(
        os.path.join(tdir, f"{trip_id}.track"),
        np.column_stack([track_m[:, 0] / M, track_m[:, 1] / M, track_m[:, 2]]),
        fmt=["%.10f", "%.10f", "%.1f"],
    )
    if route is not None:
        np.savetxt(os.path.join(tdir, f"{trip_id}.route"), np.asarray(route, dtype=int), fmt="%d")
    return tdir
