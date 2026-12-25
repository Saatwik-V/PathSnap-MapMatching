"""
Split-leakage check for the RAW dataset: no trip may appear in more than one of train / student_test / evaluator_test.

    python scripts/check_partition_overlap.py [--data-root PATH]

Two tests per pair of partitions:
  * same trip id in both partitions, or
  * byte-identical .track files under different ids (a duplicated trip that was renamed).
Exit status 1 if any overlap is found, 2 if no dataset is present (this repository does not ship it).
"""

from __future__ import annotations

import argparse
import hashlib
import itertools
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import pathsnap_config as cfg


def partition_trips(data_root: str) -> dict[str, dict[str, str]]:
    """partition -> {trip_id: sha256 of its .track file}"""
    out: dict[str, dict[str, str]] = {}
    for part in cfg.PARTITIONS:
        d = os.path.join(data_root, part)
        trips: dict[str, str] = {}
        if os.path.isdir(d):
            for t in sorted(os.listdir(d)):
                track = os.path.join(d, t, f"{t}.track")
                if os.path.isfile(track):
                    with open(track, "rb") as f:
                        trips[t] = hashlib.sha256(f.read()).hexdigest()
        out[part] = trips
    return out


def find_overlaps(parts: dict[str, dict[str, str]]) -> list[str]:
    problems = []
    for a, b in itertools.combinations(parts, 2):
        for t in sorted(set(parts[a]) & set(parts[b])):
            problems.append(f"trip id {t} is in both {a} and {b}")
        hashes_b = {h: t for t, h in parts[b].items()}
        for t, h in parts[a].items():
            if h in hashes_b and hashes_b[h] != t:
                problems.append(f"{a}/{t} and {b}/{hashes_b[h]} have identical .track files")
    return problems


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data-root", default=None)
    root = ap.parse_args().data_root or cfg.find_data_root()
    if not root:
        print("No dataset found (set PATHSNAP_DATA_DIR or place 'Student folder/' in the repo root). Nothing checked.")
        return 2
    parts = partition_trips(root)
    print({p: len(t) for p, t in parts.items()})
    problems = find_overlaps(parts)
    for p in problems:
        print("OVERLAP:", p)
    print("OK: partitions are disjoint (ids and track contents)" if not problems else f"{len(problems)} problem(s) found")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
