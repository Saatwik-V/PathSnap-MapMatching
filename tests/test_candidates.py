"""Candidate generation (data_processing/candidate_gen.py) on roads small enough to check by hand.

Layout used in most tests (metres, x east / y north)::

        n2 (100,100)
         ^
         | a1 (n1 -> n2, heading north)
    n0 --a0--> n1 (100,0)         a2 = n1 -> n0 (the opposite-direction twin of a0)
    (0,0)
"""

import numpy as np
import pytest

from data_processing.candidate_gen import process_trip_candidates
from tests.helpers import write_meter_trip

NODES = [(0, 0), (100, 0), (100, 100)]
ARCS = [(0, 1), (1, 2), (1, 0)]  # a0 east, a1 north, a2 west (twin of a0)


@pytest.fixture()
def hand_trip(tmp_path):
    # Three GPS points moving east at 30 m per second, 5-10 m north of the road.
    track = [(20, 5, 1), (50, 10, 2), (80, 5, 3)]
    write_meter_trip(str(tmp_path), "00000001", NODES, ARCS, track, route=[0, 1])
    return str(tmp_path)


def row(df, obs, arc):
    r = df[(df.obs_idx == obs) & (df.candidate_arc_id == arc)]
    assert len(r) == 1, f"expected exactly one row for obs {obs} arc {arc}"
    return r.iloc[0]


def test_perpendicular_distance_and_projection_match_hand_calculation(hand_trip):
    df = process_trip_candidates("00000001", hand_trip, k_candidates=10)
    # GPS point 1 is (50, 10). Road a0 is the x-axis from 0 to 100.
    a0 = row(df, 1, 0)
    assert a0.perp_dist == pytest.approx(10.0, abs=0.01)  # 10 m north of the road
    assert a0.proj_ratio == pytest.approx(0.5, abs=0.001)  # halfway along it
    assert a0.arc_length == pytest.approx(100.0, abs=0.01)
    assert a0.dist_to_start == pytest.approx(np.hypot(50, 10), abs=0.01)  # 50.99
    assert a0.dist_to_end == pytest.approx(np.hypot(50, 10), abs=0.01)


def test_point_beyond_the_end_of_a_road_is_measured_to_the_end_node_not_the_infinite_line(tmp_path):
    # GPS point at (150, -30): past the east end of a0 (which stops at x=100) and south of a1's start (100, 0).
    write_meter_trip(str(tmp_path), "00000001", NODES, ARCS, [(140, -30, 1), (150, -30, 2), (160, -30, 3)], route=[0, 1])
    df = process_trip_candidates("00000001", str(tmp_path), k_candidates=10)
    a0, a1 = row(df, 1, 0), row(df, 1, 1)
    assert a0.proj_ratio == 1.0 and a0.perp_dist == pytest.approx(np.hypot(50, 30), abs=0.01)  # 58.31, not 30 (line distance)
    assert a1.proj_ratio == 0.0 and a1.perp_dist == pytest.approx(np.hypot(50, 30), abs=0.01)


def test_projection_is_clamped_to_the_segment_ends(hand_trip):
    df = process_trip_candidates("00000001", hand_trip, k_candidates=10)
    # GPS point 1 (50,10) against a1 (the northbound road at x=100): the foot of the perpendicular is
    # (100,10) -> proj 0.1, perp 50. For GPS point 0 (20,5) the perpendicular lands inside as well.
    a1 = row(df, 1, 1)
    assert a1.proj_ratio == pytest.approx(0.1, abs=0.001)
    assert a1.perp_dist == pytest.approx(50.0, abs=0.01)
    # GPS point 0 (20,5) against a2 (westbound, starts at (100,0)): 80 m "behind" its start in travel terms
    a2 = row(df, 0, 2)
    assert a2.proj_ratio == pytest.approx(0.8, abs=0.001)


def test_heading_error_distinguishes_a_road_from_its_opposite_twin(hand_trip):
    df = process_trip_candidates("00000001", hand_trip, k_candidates=10)
    # The vehicle drives due east (heading 0 deg). a0 points east, a2 west, a1 north.
    assert row(df, 1, 0).heading_error == pytest.approx(0.0, abs=0.01)
    assert row(df, 1, 2).heading_error == pytest.approx(180.0, abs=0.01)
    assert row(df, 1, 1).heading_error == pytest.approx(90.0, abs=0.01)
    # a0 and a2 are the same piece of road: identical distance, opposite heading. That is why direction is the main error source.
    assert row(df, 1, 0).perp_dist == row(df, 1, 2).perp_dist


def test_labels_follow_route_membership(hand_trip):
    df = process_trip_candidates("00000001", hand_trip, k_candidates=10)
    # route = [a0, a1]; a2 is not on it
    assert set(df[df.label_y == 1].candidate_arc_id) == {0, 1}
    assert (df[df.candidate_arc_id == 2].label_y == 0).all()


def test_label_is_set_membership_not_time_aligned(hand_trip):
    """Documents a known weakness: a1 is labelled correct even for GPS points that are 50 m away from it,
    because it is somewhere on the route. See docs/04-design-decisions.md."""
    df = process_trip_candidates("00000001", hand_trip, k_candidates=10)
    assert row(df, 0, 1).label_y == 1
    assert row(df, 0, 1).perp_dist > 40


def test_k_larger_than_number_of_arcs_returns_every_arc_once(hand_trip):
    df = process_trip_candidates("00000001", hand_trip, k_candidates=10)  # only 3 arcs exist
    assert len(df) == 3 * 3
    assert df.groupby("obs_idx").candidate_arc_id.nunique().eq(3).all()


def test_k_limits_candidates_and_ranks_by_midpoint_distance(hand_trip):
    df = process_trip_candidates("00000001", hand_trip, k_candidates=2)
    assert df.groupby("obs_idx").size().eq(2).all()
    first = df[df.obs_idx == 1].sort_values("candidate_rank")
    # a0 and a2 share the midpoint (50,0); a1's midpoint (100,50) is much farther, so a1 is dropped at K=2
    assert set(first.candidate_arc_id) == {0, 2}
    assert list(first.candidate_rank) == [0, 1]


def test_missing_files_give_empty_frame(tmp_path):
    assert process_trip_candidates("00000099", str(tmp_path)).empty


def test_midpoint_index_can_miss_a_long_arc_known_limitation(tmp_path):
    """KNOWN LIMITATION (docs/00-gap-analysis.md G12): candidates come from a KD-tree over arc MIDPOINTS.
    A 2 km road passes 5 m from the GPS point, but its midpoint is 900 m away, so with K=10 it is never a
    candidate while ten short side streets 40 m away are."""
    nodes = [(-1000, 0), (1000, 0)]  # long arc: n0 -> n1, midpoint (0, 0)
    arcs = [(0, 1)]
    for i in range(12):  # twelve 10 m side streets at y=40 around x=900
        x = 880 + 4 * i
        nodes += [(x, 40), (x + 3, 40)]
        arcs.append((len(nodes) - 2, len(nodes) - 1))
    track = [(899, 5, 1), (901, 5, 2)]
    write_meter_trip(str(tmp_path), "00000002", nodes, arcs, track, route=[0])

    k10 = process_trip_candidates("00000002", str(tmp_path), k_candidates=10)
    assert 0 not in set(k10.candidate_arc_id), "the long arc is missed at K=10"
    assert k10.label_y.sum() == 0  # ... so this point has NO correct candidate at all

    k13 = process_trip_candidates("00000002", str(tmp_path), k_candidates=13)
    long_arc = k13[k13.candidate_arc_id == 0]
    assert len(long_arc) == 2 and long_arc.perp_dist.max() == pytest.approx(5.0, abs=0.01)
