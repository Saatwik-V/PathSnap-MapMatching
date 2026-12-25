"""HMM + Viterbi decoder (hmm_viterbi/viterbi.py) on a toy HMM whose best path and probability are known by hand."""

import itertools
import math

import networkx as nx
import numpy as np
import pytest

from hmm_viterbi import viterbi as V

SIGMA, BETA = 25.0, 50.0


def line_graph(lengths, extra_isolated_arc=False):
    """Directed chain 0->1->2->...; arc i goes node i -> node i+1 with the given length in metres.
    With extra_isolated_arc, one more arc (id len(lengths)) joins two nodes that connect to nothing."""
    G = nx.DiGraph()
    endpoints = {}
    for i, w in enumerate(lengths):
        G.add_edge(i, i + 1, weight=float(w), arc_id=i)
        endpoints[i] = (i, i + 1)
    if extra_isolated_arc:
        a = len(lengths)
        u, v = 100, 101
        G.add_edge(u, v, weight=50.0, arc_id=a)
        endpoints[a] = (u, v)
    return G, endpoints


def make_ctx(candidates_per_t, gc_dist, G, endpoints, route_arcs=frozenset()):
    return {
        "trip_id": "toy",
        "candidates_per_t": candidates_per_t,
        "timesteps": list(range(len(candidates_per_t))),
        "gc_dist": np.asarray(gc_dist, dtype=float),
        "arc_endpoints": endpoints,
        "dist_index": V.GraphDistanceIndex(G),
        "G": G,
        "route_arcs": set(route_arcs),
        "model_name": "hand-made",
    }


@pytest.fixture()
def hand_hmm():
    """
    arcs: 0: n0->n1   1: n1->n2   2: n100->n101 (an island, unreachable from the others)
    t=0 candidates (arc, classifier prob, perp dist m): (0, 0.90, 0)  (2, 0.95, 0)
    t=1 candidates:                                      (1, 0.90, 0)  (2, 0.50, 0)
    GPS moved 20 m between the two points.
    """
    G, ep = line_graph([100, 100], extra_isolated_arc=True)
    cands = [[(0, 0.90, 0.0), (2, 0.95, 0.0)], [(1, 0.90, 0.0), (2, 0.50, 0.0)]]
    return make_ctx(cands, [0.0, 20.0], G, ep, route_arcs={0, 1})


def test_viterbi_picks_the_connected_path_with_the_hand_computed_probability(hand_hmm):
    r = V.decode_viterbi(hand_hmm, sigma=SIGMA, beta=BETA)
    assert r["predicted_arc_ids"] == [0, 1]
    # Best path 0 -> 1: emissions 0.9 and 0.9 (perp dist 0 => spatial factor 1), transition exp(-|0-20|/50) = exp(-0.4)
    expected = 0.9 * math.exp(-0.4) * 0.9
    assert math.exp(r["best_log_prob"]) == pytest.approx(expected, rel=1e-9)
    assert expected == pytest.approx(0.54296, abs=1e-4)


def test_viterbi_beats_pointwise_argmax_when_the_best_point_is_off_the_network(hand_hmm):
    r = V.decode_viterbi(hand_hmm, sigma=SIGMA, beta=BETA)
    # Classifier alone takes the highest probability at every step: arc 2 (0.95) then arc 1 (0.90): a jump onto an island.
    assert r["classifier_only_arc_ids"] == [2, 1]
    assert r["classifier_only_pointwise_accuracy"] == 0.5
    assert r["pointwise_accuracy"] == 1.0
    assert r["classifier_only_route_continuity_pct"] == 0.0
    assert r["route_continuity_pct"] == 100.0


def test_staying_on_the_same_arc_is_a_valid_transition(hand_hmm):
    # Make the island arc clearly the best at both steps: 0.95*exp(-0.4)*0.5 vs the connected 0.54 path
    hand_hmm["candidates_per_t"] = [[(2, 0.99, 0.0), (0, 0.10, 0.0)], [(2, 0.99, 0.0), (1, 0.10, 0.0)]]
    r = V.decode_viterbi(hand_hmm, sigma=SIGMA, beta=BETA)
    assert r["predicted_arc_ids"] == [2, 2]
    assert math.exp(r["best_log_prob"]) == pytest.approx(0.99 * math.exp(-0.4) * 0.99, rel=1e-9)


def brute_force_best(ctx, sigma, beta):
    """Reference implementation: enumerate every path, multiply probabilities (tiny problems only)."""
    cands = ctx["candidates_per_t"]
    best = (-np.inf, None)
    for combo in itertools.product(*[range(len(c)) for c in cands]):
        lp = 0.0
        for t, ci in enumerate(combo):
            arc, prob, d = cands[t][ci]
            lp += math.log(max(prob * math.exp(-(d**2) / (2 * sigma**2)), V.MIN_PROB))
            if t > 0:
                prev_arc = cands[t - 1][combo[t - 1]][0]
                dg = ctx["dist_index"].distance(prev_arc, arc, ctx["arc_endpoints"])
                tr = V.MIN_PROB if not np.isfinite(dg) else max(math.exp(-abs(dg - ctx["gc_dist"][t]) / beta), V.MIN_PROB)
                lp += math.log(tr)
        if lp > best[0]:
            best = (lp, [cands[t][ci][0] for t, ci in enumerate(combo)])
    return best


@pytest.mark.parametrize("seed", range(8))
def test_viterbi_equals_exhaustive_search_on_random_small_problems(seed):
    rng = np.random.default_rng(seed)
    G, ep = line_graph([60, 80, 120, 90, 70, 100], extra_isolated_arc=True)
    n_arcs = len(ep)
    T = 4
    cands = []
    for _ in range(T):
        arcs = rng.choice(n_arcs, size=3, replace=False)
        cands.append([(int(a), float(rng.uniform(0.05, 0.99)), float(rng.uniform(0, 40))) for a in arcs])
    gc = [0.0] + list(rng.uniform(0, 150, T - 1))
    ctx = make_ctx(cands, gc, G, ep)
    r = V.decode_viterbi(ctx, sigma=SIGMA, beta=BETA, repair_gaps=False)
    ref_lp, ref_path = brute_force_best(ctx, SIGMA, BETA)
    assert r["best_log_prob"] == pytest.approx(ref_lp, rel=1e-9, abs=1e-9)
    assert r["predicted_arc_ids"] == ref_path


def test_single_timestep_returns_best_emission():
    G, ep = line_graph([100, 100])
    ctx = make_ctx([[(0, 0.6, 30.0), (1, 0.5, 0.0)]], [0.0], G, ep, route_arcs={1})
    r = V.decode_viterbi(ctx, sigma=SIGMA, beta=BETA)
    # arc 0: 0.6*exp(-900/1250)=0.292 ; arc 1: 0.5 -> arc 1 wins although its classifier probability is lower
    assert r["predicted_arc_ids"] == [1]
    assert r["pointwise_accuracy"] == 1.0


def test_small_sigma_makes_distance_dominate_the_classifier():
    G, ep = line_graph([100, 100])
    ctx = make_ctx([[(0, 0.95, 20.0), (1, 0.40, 2.0)]], [0.0], G, ep)
    assert V.decode_viterbi(ctx, sigma=100.0, beta=BETA)["predicted_arc_ids"] == [0]  # lenient about distance
    assert V.decode_viterbi(ctx, sigma=5.0, beta=BETA)["predicted_arc_ids"] == [1]  # strict about distance


def test_zero_probabilities_do_not_crash_the_log_space_recurrence():
    G, ep = line_graph([100, 100])
    ctx = make_ctx([[(0, 0.0, 10.0)], [(1, 0.0, 10.0)]], [0.0, 10.0], G, ep)
    r = V.decode_viterbi(ctx)
    assert r["predicted_arc_ids"] == [0, 1] and np.isfinite(r["best_log_prob"])  # floored at MIN_PROB, never log(0)


def test_unreachable_transition_is_floored_not_infinite(hand_hmm):
    hand_hmm["candidates_per_t"] = [[(0, 0.9, 0.0)], [(2, 0.9, 0.0)]]  # the only option jumps onto the island
    r = V.decode_viterbi(hand_hmm)
    assert r["predicted_arc_ids"] == [0, 2]
    assert math.exp(r["best_log_prob"]) == pytest.approx(0.9 * V.MIN_PROB * 0.9, rel=1e-9)


def test_no_reference_route_gives_nan_accuracy_not_a_crash(hand_hmm):
    hand_hmm["route_arcs"] = set()
    r = V.decode_viterbi(hand_hmm)
    assert math.isnan(r["pointwise_accuracy"])


def test_empty_input_is_rejected_clearly():
    G, ep = line_graph([100])
    with pytest.raises(ValueError, match="at least one timestep"):
        V.decode_viterbi(make_ctx([], [], G, ep))


# --------------------------------------------------------------------------- gap repair
def test_repair_splices_the_real_shortest_path_into_a_gap():
    G, ep = line_graph([100, 100, 100, 100])  # a0 n0->n1, a1 n1->n2, a2 n2->n3, a3 n3->n4
    out = V.repair_route_gaps([0, 3], G, ep, V.GraphDistanceIndex(G))
    assert out == {"sequence": [0, 1, 2, 3], "n_repaired": 1, "n_unrepairable": 0}
    assert V.route_continuity_pct(out["sequence"], ep) == 100.0


def test_repair_leaves_adjacent_and_repeated_arcs_alone():
    G, ep = line_graph([100, 100, 100])
    out = V.repair_route_gaps([0, 0, 1, 2], G, ep, V.GraphDistanceIndex(G))
    assert out["sequence"] == [0, 1, 2] and out["n_repaired"] == 0 and out["n_unrepairable"] == 0


def test_repair_does_not_invent_a_path_beyond_the_search_radius():
    G, ep = line_graph([300, 300, 300, 300])  # n1 -> n3 is 600 m, beyond the 400 m cutoff
    out = V.repair_route_gaps([0, 3], G, ep, V.GraphDistanceIndex(G))
    assert out["sequence"] == [0, 3] and out["n_repaired"] == 0 and out["n_unrepairable"] == 1


def test_repair_cannot_go_backwards_on_a_one_way_graph():
    G, ep = line_graph([100, 100, 100, 100])
    out = V.repair_route_gaps([3, 0], G, ep, V.GraphDistanceIndex(G))
    assert out["n_unrepairable"] == 1 and out["sequence"] == [3, 0]


def test_repair_handles_short_sequences():
    G, ep = line_graph([100])
    idx = V.GraphDistanceIndex(G)
    assert V.repair_route_gaps([], G, ep, idx)["sequence"] == []
    assert V.repair_route_gaps([0], G, ep, idx)["sequence"] == [0]


def test_decode_with_and_without_repair_keeps_per_point_arcs_identical():
    G, ep = line_graph([100, 100, 100, 100])
    # Force a decoded jump 0 -> 3 (nothing else is offered) and compare the two modes
    ctx = make_ctx([[(0, 0.9, 0.0)], [(3, 0.9, 0.0)]], [0.0, 250.0], G, ep, route_arcs={0, 1, 2, 3})
    with_fix = V.decode_viterbi(ctx, repair_gaps=True)
    without = V.decode_viterbi(ctx, repair_gaps=False)
    assert with_fix["predicted_arc_ids"] == without["predicted_arc_ids"] == [0, 3]  # per-point answer is never changed by repair
    assert with_fix["repaired_route_arc_ids"] == [0, 1, 2, 3]
    assert without["repaired_route_arc_ids"] == [0, 3]
    assert with_fix["route_continuity_pct"] == 100.0 and without["route_continuity_pct"] == 0.0
    assert with_fix["n_gaps_repaired"] == 1
    assert with_fix["pre_repair_route_continuity_pct"] == 0.0


# --------------------------------------------------------------------------- helpers
def test_route_continuity_pct_strict_directed_rule():
    ep = {0: (0, 1), 1: (1, 0), 2: (1, 2)}  # arc 1 is the opposite-direction twin of arc 0
    assert V.route_continuity_pct([0, 2], ep) == 100.0
    assert V.route_continuity_pct([0, 1, 2], ep) == pytest.approx(50.0)  # 0->1 ok (end 1 == start 1), 1->2 breaks: end 0 != start 1
    assert V.route_continuity_pct([0], ep) == 100.0 and V.route_continuity_pct([], ep) == 100.0


def test_haversine_one_degree_at_the_equator():
    assert V._haversine_m(0, 0, 1, 0) == pytest.approx(111194.93, abs=0.5)
    assert V._haversine_m(5, 5, 5, 5) == 0.0


def test_graph_distance_index_caches_one_search_per_source_node(monkeypatch):
    G, ep = line_graph([100, 100, 100])
    calls = []
    real = nx.single_source_dijkstra

    def counting(*a, **k):
        calls.append(a[1])
        return real(*a, **k)

    monkeypatch.setattr(nx, "single_source_dijkstra", counting)
    idx = V.GraphDistanceIndex(G)
    assert idx.distance(0, 1, ep) == 0.0  # end of arc0 == start of arc1
    assert idx.distance(0, 2, ep) == 100.0  # via arc1
    assert idx.node_path(0, 2, ep) == [1, 2]
    assert idx.distance(1, 1, ep) == 0.0 and idx.node_path(1, 1, ep) == []  # same arc: no search
    assert calls == [1]  # all three queries came from node 1: exactly one Dijkstra run
    assert idx.distance(2, 0, ep) == np.inf  # cannot drive backwards on a one-way chain


def test_load_trip_graph_weights_are_haversine_lengths(tmp_path):
    from tests.helpers import write_meter_trip

    write_meter_trip(str(tmp_path), "00000005", [(0, 0), (0, 111.139)], [(0, 1), (1, 0)], [(0, 0, 1), (0, 10, 2)])
    G, endpoints, lengths, nodes, arcs = V.load_trip_graph("00000005", str(tmp_path))
    assert endpoints == {0: (0, 1), 1: (1, 0)}
    # 111.139 m of latitude is 0.001 degrees -> haversine with R=6371 km gives 111.195 m
    assert lengths[0] == pytest.approx(111.195, abs=0.01)
    assert G[0][1]["arc_id"] == 0 and G[1][0]["arc_id"] == 1
