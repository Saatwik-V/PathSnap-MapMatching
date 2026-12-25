"""API-side scoring helpers (api/utils.py): continuity definitions, ground-truth metrics, coordinates."""

import pandas as pd
import pytest

from api import utils as U


def arcs_df(pairs):
    df = pd.DataFrame(pairs, columns=["from_node", "to_node"])
    df["arc_id"] = range(len(df))
    return df


# arcs: 0: 0->1   1: 1->0 (opposite twin of 0)   2: 1->2   3: 2->3
ARCS = arcs_df([(0, 1), (1, 0), (1, 2), (2, 3)])


def test_strict_continuity_counts_only_drivable_transitions():
    assert U.compute_route_continuity([0, 2, 3], ARCS) == 100.0  # 0->1, 1->2, 2->3
    assert U.compute_route_continuity([0, 3], ARCS) == 0.0  # jump: end of arc0 is node 1, arc3 starts at node 2
    assert U.compute_route_continuity([0, 2, 0], ARCS) == 50.0  # 0->2 fine; 2 ends at node 2, arc0 starts at node 0


def test_strict_continuity_rejects_driving_the_opposite_twin_but_legacy_rule_accepts_it():
    """The bug found in the audit: arc 0 (0->1) followed by arc 1 (1->0) shares nodes but is a U-turn on the same street."""
    seq = [0, 1, 2]  # east, then back west on the twin, then north
    assert U.compute_route_continuity(seq, ARCS) == 50.0
    assert U.compute_route_continuity_undirected(seq, ARCS) == 100.0  # legacy: "shares a node" => connected


def test_continuity_edge_cases_and_repeat_collapsing():
    assert U.compute_route_continuity([], ARCS) == 100.0
    assert U.compute_route_continuity([2], ARCS) == 100.0
    assert U.compute_route_continuity([2, 2, 2], ARCS) == 100.0  # repeats collapse to one arc
    assert U.compute_route_continuity([0, 0, 2, 2, 3], ARCS) == 100.0


def test_continuity_and_hmm_module_agree():
    from hmm_viterbi.viterbi import route_continuity_pct

    endpoints = U._arc_endpoint_map(ARCS)
    for seq in ([0, 2, 3], [0, 1, 2], [0, 3], [3, 2, 0, 1]):
        assert U.compute_route_continuity(seq, ARCS) == pytest.approx(route_continuity_pct(seq, endpoints), abs=0.01)


def test_ground_truth_metrics_hand_example():
    # 5 GPS points predicted on arcs [1,1,2,9,9]; the reference route is {1,2,3,4}
    m = U.compute_ground_truth_metrics([1, 1, 2, 9, 9], [1, 2, 3, 4], None, None, None)
    assert m["top1_accuracy"] == 0.6  # 3 of 5 points are on a reference arc
    # predicted SET {1,2,9}, reference SET {1,2,3,4}: overlap 2 -> precision 2/3, recall 2/4
    assert m["precision"] == pytest.approx(0.6667, abs=1e-4)
    assert m["recall"] == 0.5
    assert m["macro_f1"] == pytest.approx(2 * (2 / 3) * 0.5 / (2 / 3 + 0.5), abs=1e-4)  # 0.5714


def test_ground_truth_metrics_perfect_empty_and_disjoint():
    assert U.compute_ground_truth_metrics([1, 2], [1, 2], None, None, None) == {"top1_accuracy": 1.0, "macro_f1": 1.0, "precision": 1.0, "recall": 1.0}
    none = U.compute_ground_truth_metrics([1, 2], [], None, None, None)
    assert none["top1_accuracy"] == 0.0 and "note" in none  # no reference supplied
    disjoint = U.compute_ground_truth_metrics([7, 8], [1, 2], None, None, None)
    assert disjoint["top1_accuracy"] == 0.0 and disjoint["macro_f1"] == 0.0
    assert U.compute_ground_truth_metrics([], [1], None, None, None)["top1_accuracy"] == 0.0  # zero predictions: no ZeroDivisionError


def test_accuracy_is_set_membership_so_a_wrong_time_still_counts():
    """Documents the metric weakness (G3): arcs 1 and 2 are both on the route, so swapping their order loses nothing."""
    assert U.compute_ground_truth_metrics([2, 2, 1, 1], [1, 2], None, None, None)["top1_accuracy"] == 1.0


def test_route_coordinates_join_arcs_without_duplicating_shared_nodes():
    nodes = pd.DataFrame({"lon": [10.0, 10.1, 10.2, 10.3], "lat": [50.0, 50.1, 50.2, 50.3]})
    nodes["node_id"] = range(4)
    coords = U.get_route_coordinates([0, 2, 3], ARCS, nodes)
    assert coords == [[50.0, 10.0], [50.1, 10.1], [50.2, 10.2], [50.3, 10.3]]  # [lat, lon], node 1 and 2 appear once
    assert U.get_route_coordinates([], ARCS, nodes) == []
    assert U.get_route_coordinates([99], ARCS, nodes) == []  # unknown arc ids are skipped


def test_trip_id_validation():
    assert U.is_valid_trip_id("00000007")
    for bad in ("", "7", "0000007", "000000007", "abcdefgh", "../../etc", "0000000 ", "0000000\n", "٠٠٠٠٠٠٠٧"):
        assert not U.is_valid_trip_id(bad), bad
    assert not U.is_valid_trip_id(None)  # type: ignore[arg-type]


def test_find_trip_folder_refuses_path_tricks_and_prefers_evaluator(tmp_path):
    for part in ("train", "student_test", "evaluator_test"):
        (tmp_path / part / "00000001").mkdir(parents=True)
    (tmp_path / "train" / "00000002").mkdir()
    assert U.find_trip_folder("00000001", str(tmp_path)).endswith("evaluator_test/00000001")
    assert U.find_trip_folder("00000002", str(tmp_path)).endswith("train/00000002")
    with pytest.raises(FileNotFoundError):
        U.find_trip_folder("00000003", str(tmp_path))
    with pytest.raises(ValueError):
        U.find_trip_folder("../../etc", str(tmp_path))


def test_list_available_trips_prefers_evaluator_then_student_and_ignores_junk(tmp_path):
    (tmp_path / "student_test" / "00000005").mkdir(parents=True)
    (tmp_path / "student_test" / "notes").mkdir()
    assert U.list_available_trips(str(tmp_path)) == ["00000005"]
    (tmp_path / "evaluator_test" / "00000009").mkdir(parents=True)
    (tmp_path / "evaluator_test" / "00000008").mkdir()
    assert U.list_available_trips(str(tmp_path)) == ["00000008", "00000009"]
    assert U.list_available_trips(str(tmp_path / "nowhere")) == []
