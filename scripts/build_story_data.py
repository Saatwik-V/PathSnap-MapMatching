"""
Builds the STORY data for the public PathSnap demo: per-stage, per-fix results and the decision inspector.

    python scripts/build_story_data.py                 # writes web/api/data/story/<id>.json
    python scripts/build_story_data.py --check         # rebuild in memory, fail if the files on disk differ

Run it BEFORE `scripts/build_replay_data.py` (that script reads the story files to fill index.json, summary.json and MANIFEST.json).

What it does, and why it is allowed to publish (details and evidence: docs/11-story-data-feasibility.md)
  * The raw course data is not in the repository, but results/test_features.csv holds every observation of the ten student-test
    trips with all 10 candidates and the 12 features, and the tuned classifier is committed. Scoring it gives the per-point
    classifier result for ALL observations. It is checked against results/hmm_vs_classifier_studenttest.csv (exact).
  * The HMM and repair stages need the road graph with arc ids. That exists nowhere, but for the two trips whose saved map holds the
    COMPLETE local network the graph can be rebuilt: arc ids are recovered by matching the stored candidate features
    (arc_length, perp_dist, dist_to_start, dist_to_end) against map arcs. The project's own decode_viterbi then runs unchanged.
    The result must equal the saved numbers (accuracy, continuity before and after repair, gaps, twin share, wrong runs) and the saved
    red route in the map, or the build raises Discrepancy and writes nothing. For the other eight trips the map holds a random
    sample of the network, so no HMM-derived data is produced for them (level "points").
Needs numpy, pandas, scikit-learn and networkx (all in requirements.txt). Deterministic.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import networkx as nx  # noqa: E402

import pathsnap_config as cfg  # noqa: E402
from hmm_viterbi.viterbi import GraphDistanceIndex, _haversine_m, decode_viterbi  # noqa: E402
from model_io import load_model_bundle  # noqa: E402
from scripts.build_replay_data import (  # noqa: E402
    MAPS,
    NETWORK_ARC_CAP,
    OUT,
    Discrepancy,
    NodeTable,
    dumps,
    pair_up,
    parse_folium,
    read_csv,
)

SCHEMA_VERSION = 1
K = cfg.K_CANDIDATES
SYNTHETIC_ID0 = 10_000_000  # ids for map arcs that were never a candidate (only used inside the rebuilt graph)
MATCH_TOL_M = 0.6  # map coordinates are rounded to 6 decimals (about 0.1 m); the stored features to 0.01 m
TWIN_TOL = 0.011
MAX_STORY_BYTES = 400_000
STAGE_LABELS = {
    "nearest": "Nearest road",
    "classifier": "Classifier alone",
    "hmm": "+ HMM and Viterbi",
    "repair": "+ Connectivity repair",
}
SCORING = (
    "A fix is right (0) when the arc the stage chose for it is anywhere on the trip's reference route (the project's label_y: set "
    "membership, timing ignored). Otherwise it is wrong (1), or wrong_reverse_twin (2) when the chosen arc is not on the route but the "
    "opposite-direction arc of a route arc (the other side of the same street). Counts and running_correct cover ALL observations."
)
EMISSION_FORMULA = "prob * exp(-dist_m^2 / (2 * sigma_m^2)), floored at 1e-6 (hmm_viterbi/viterbi.py); not normalised"


# --------------------------------------------------------------------------------------
# Scoring the committed classifier on the saved candidate table
# --------------------------------------------------------------------------------------
def score_test_features() -> pd.DataFrame:
    te = pd.read_csv(cfg.TEST_FEATURES_CSV, dtype={"trip_id": str})
    bundle = load_model_bundle(cfg.TUNED_MODEL_PATH)
    x = te[cfg.FEATURE_COLS].to_numpy()
    if bundle.get("scaler") is not None:
        x = bundle["scaler"].transform(x)
    te["prob"] = bundle["model"].predict_proba(x)[:, 1]
    return te.sort_values(["trip_id", "obs_idx", "candidate_rank"], kind="stable").reset_index(drop=True)


def cand_matrix(trip: pd.DataFrame, col: str) -> np.ndarray:
    n = int(trip["obs_idx"].max()) + 1
    if len(trip) != n * K:
        raise Discrepancy(f"trip {trip['trip_id'].iloc[0]}: expected {K} candidates per observation")
    return trip[col].to_numpy().reshape(n, K)


def twin_of_route_signature(m: dict[str, np.ndarray]) -> np.ndarray:
    """(n, K) bool: candidate is NOT on the route but its opposite-direction twin (same length and distance, start and end
    distances swapped) is a candidate that IS on the route. Both twins of a street share the same arc midpoint, so they appear together."""
    on = m["label_y"] == 1
    out = np.zeros_like(on)
    for i in range(K):
        for j in range(K):
            if i == j:
                continue
            same = (
                (np.abs(m["arc_length"][:, i] - m["arc_length"][:, j]) <= TWIN_TOL)
                & (np.abs(m["perp_dist"][:, i] - m["perp_dist"][:, j]) <= TWIN_TOL)
                & (np.abs(m["dist_to_start"][:, i] - m["dist_to_end"][:, j]) <= TWIN_TOL)
                & (np.abs(m["dist_to_end"][:, i] - m["dist_to_start"][:, j]) <= TWIN_TOL)
            )
            out[:, i] |= same & on[:, j] & ~on[:, i]
    return out


# --------------------------------------------------------------------------------------
# Rebuilding geometry and the graph for a trip whose saved map has the complete network
# --------------------------------------------------------------------------------------
class TripGeometry:
    """Arc id -> ((lat, lon), (lat, lon)) for every candidate arc, recovered by feature matching against the saved map."""

    def __init__(self, trip_id: str, parsed: dict, trip: pd.DataFrame, mats: dict[str, np.ndarray]) -> None:
        self.trip_id = trip_id
        gps = {g[2]: (g[0], g[1]) for g in parsed["gps"]}
        self.truth = pair_up(parsed["truth_flat"])
        self.pred = pair_up(parsed["pred_flat"])
        net = [(tuple(a), tuple(b)) for a, b in parsed["network"]]
        self.arcs = sorted(set(net) | set(self.truth) | set(self.pred))
        self.n_obs = int(trip["obs_idx"].max()) + 1
        mean_lat = float(np.mean([g[0] for g in gps.values()]))
        self.lat_m = cfg.METERS_PER_DEG_LAT
        self.lon_m = self.lat_m * math.cos(math.radians(mean_lat))
        self.u = np.array([self._xy(*a[0]) for a in self.arcs])
        self.v = np.array([self._xy(*a[1]) for a in self.arcs])
        self.d = self.v - self.u
        self.length = np.hypot(self.d[:, 0], self.d[:, 1])
        self.pos = np.full((self.n_obs, 2), np.nan)
        for i, (la, lo) in gps.items():
            self.pos[i] = self._xy(la, lo)
        self.m = mats
        self.ids = mats["candidate_arc_id"]
        self.amap: dict[int, int] = {}
        self._match(sorted(gps))
        self._locate_unshown_points()
        known_obs = [i for i in range(self.n_obs) if not np.isnan(self.pos[i, 0])]
        self._match(known_obs)
        missing = sorted(set(np.unique(self.ids).tolist()) - set(self.amap))
        if missing:
            raise Discrepancy(f"{trip_id}: {len(missing)} candidate arcs could not be located in the saved map")

    def _xy(self, lat: float, lon: float) -> np.ndarray:
        return np.array([lon * self.lon_m, lat * self.lat_m])

    def _features(self, p: np.ndarray):
        ap = p - self.u
        safe = np.where(self.length == 0, 1e-6, self.length)
        t = np.clip((ap * self.d).sum(1) / (safe * safe), 0, 1)
        cl = self.u + t[:, None] * self.d
        return np.hypot(*(p - cl).T), np.hypot(*(p - self.u).T), np.hypot(*(p - self.v).T)

    def _match(self, obs_list: list[int]) -> None:
        """Vote: every candidate row of a located observation names the map arcs whose four features agree within tolerance."""
        votes: dict[int, dict[int, int]] = {}
        for o in obs_list:
            pdist, ds, de = self._features(self.pos[o])
            for r in range(K):
                a = int(self.ids[o, r])
                if a in self.amap:
                    continue
                ok = (
                    (np.abs(self.length - self.m["arc_length"][o, r]) < MATCH_TOL_M)
                    & (np.abs(pdist - self.m["perp_dist"][o, r]) < MATCH_TOL_M)
                    & (np.abs(ds - self.m["dist_to_start"][o, r]) < MATCH_TOL_M)
                    & (np.abs(de - self.m["dist_to_end"][o, r]) < MATCH_TOL_M)
                )
                for i in np.flatnonzero(ok):
                    votes.setdefault(a, {}).setdefault(int(i), 0)
                    votes[a][int(i)] += 1
        for a, c in sorted(votes.items()):
            top = max(c.values())
            best = sorted(i for i, v in c.items() if v == top)
            if len(best) == 1 or self._same_geometry(best):
                self.amap[a] = best[0]

    def _same_geometry(self, idx: list[int]) -> bool:
        return all(self.arcs[i] == self.arcs[idx[0]] for i in idx)

    def _locate_unshown_points(self) -> None:
        """Find unshown GPS points from their candidates' stored distances to arc start and end (Gauss-Newton from the line between neighbours)."""
        known = np.array([not np.isnan(self.pos[i, 0]) for i in range(self.n_obs)])
        ks = np.flatnonzero(known)
        for o in range(self.n_obs):
            if known[o]:
                continue
            rows = [r for r in range(K) if int(self.ids[o, r]) in self.amap]
            if len(rows) < 2:
                continue
            ai = np.array([self.amap[int(self.ids[o, r])] for r in rows])
            uk, vk = self.u[ai], self.v[ai]
            ds = self.m["dist_to_start"][o, rows]
            de = self.m["dist_to_end"][o, rows]
            j = int(np.searchsorted(ks, o))
            if j == 0:
                p = self.pos[ks[0]].copy()
            elif j >= len(ks):
                p = self.pos[ks[-1]].copy()
            else:
                a, b = ks[j - 1], ks[j]
                w = (o - a) / (b - a)
                p = self.pos[a] * (1 - w) + self.pos[b] * w
            res = np.inf
            for _ in range(30):
                du, dv = p - uk, p - vk
                ru, rv = np.hypot(*du.T) + 1e-9, np.hypot(*dv.T) + 1e-9
                jac = np.vstack([du / ru[:, None], dv / rv[:, None]])
                r = np.concatenate([ru - ds, rv - de])
                step = np.linalg.lstsq(jac, -r, rcond=None)[0]
                p = p + step
                res = float(np.sqrt(np.mean(r**2)))
                if np.hypot(*step) < 1e-4:
                    break
            if res <= 0.5:
                self.pos[o] = p

    def arc_coords(self, arc_id: int) -> tuple[tuple[float, float], tuple[float, float]]:
        return self.arcs[self.amap[arc_id]]


def rebuild_graph(geo: TripGeometry):
    """Directed graph of the saved map (same construction as hmm_viterbi.viterbi.load_trip_graph) plus arc id <-> endpoints."""
    node_id: dict[tuple[float, float], int] = {}

    def nid(p) -> int:
        return node_id.setdefault((round(p[0], 6), round(p[1], 6)), len(node_id))

    g = nx.DiGraph()
    for u, v in geo.arcs:
        g.add_edge(nid(u), nid(v), weight=float(_haversine_m(u[1], u[0], v[1], v[0])))
    ends: dict[int, tuple[int, int]] = {}
    for a in sorted(geo.amap):
        u, v = geo.arc_coords(a)
        ends[a] = (nid(u), nid(v))
        g[ends[a][0]][ends[a][1]]["arc_id"] = a
    nxt = SYNTHETIC_ID0
    for u, v, data in g.edges(data=True):
        if "arc_id" not in data:
            data["arc_id"] = nxt
            ends[nxt] = (u, v)
            nxt += 1
    coords = {i: p for p, i in node_id.items()}
    return g, ends, coords


def repair_with_index(seq: list[int], g: nx.DiGraph, ends: dict, dist: GraphDistanceIndex) -> tuple[list[int], list[int]]:
    """The loop of hmm_viterbi.viterbi.repair_route_gaps, additionally returning the route position of every input arc."""
    out = [seq[0]]
    at = [0]
    for a, b in zip(seq[:-1], seq[1:]):
        if a == b:
            at.append(len(out) - 1)
            continue
        if ends[a][1] == ends[b][0]:
            out.append(b)
            at.append(len(out) - 1)
            continue
        path = dist.node_path(a, b, ends)
        if path:
            for u, v in zip(path[:-1], path[1:]):
                data = g.get_edge_data(u, v)
                if data is not None and "arc_id" in data:
                    out.append(data["arc_id"])
        out.append(b)
        at.append(len(out) - 1)
    return out, at


def dedupe(seq: list[int]) -> tuple[list[int], list[int]]:
    arcs: list[int] = []
    at: list[int] = []
    for a in seq:
        if not arcs or arcs[-1] != a:
            arcs.append(a)
        at.append(len(arcs) - 1)
    return arcs, at


def continuity(seq: list[int], ends: dict) -> float:
    if len(seq) < 2:
        return 100.0
    ok = sum(1 for a, b in zip(seq[:-1], seq[1:]) if a == b or ends[a][1] == ends[b][0])
    return 100.0 * ok / (len(seq) - 1)


# --------------------------------------------------------------------------------------
# One trip
# --------------------------------------------------------------------------------------
def sig6(x: float) -> float:
    return float(f"{x:.6g}")


def stage_flags(picked_label: np.ndarray, picked_twin: np.ndarray) -> np.ndarray:
    return np.where(picked_label == 1, 0, np.where(picked_twin, 2, 1)).astype(int)


def stage_block(label: str, flags: np.ndarray, shown: list[int]) -> dict:
    n = len(flags)
    correct = (flags == 0).astype(int)
    run = np.cumsum(correct)
    return {
        "label": label,
        "n_correct": int(correct.sum()),
        "accuracy": round(float(correct.sum()) / n, 6),
        "n_wrong": int(n - correct.sum()),
        "n_wrong_reverse_twin": int((flags == 2).sum()),
        "code": [int(flags[i]) for i in shown],
        "running_correct": [int(run[i]) for i in shown],
    }


def build_story_trip(tid: str, trip: pd.DataFrame, hv: dict, da: dict) -> dict:
    parsed = parse_folium((MAPS / f"trip_{tid}_map.html").read_text(encoding="utf-8"))
    gps = parsed["gps"]
    shown = [g[2] for g in gps]
    n_obs = int(trip["obs_idx"].max()) + 1
    n_total = int(hv["n_timesteps"])
    if n_obs != n_total or shown[-1] >= n_obs:
        raise Discrepancy(f"{tid}: test_features.csv has {n_obs} observations, CSV says {n_total}")
    mats = {c: cand_matrix(trip, c) for c in ["candidate_arc_id", "prob", "perp_dist", "label_y", "arc_length", "dist_to_start", "dist_to_end"]}
    checks: list[dict] = []

    def ok(text: str) -> None:
        checks.append({"check": text, "ok": True})

    label, prob = mats["label_y"], mats["prob"]
    rows = np.arange(n_obs)
    clf_pick = prob.argmax(1)  # first maximum, nearest-first order (ties do not occur)
    near_pick = np.zeros(n_obs, dtype=int)
    twin_sig = twin_of_route_signature(mats)

    clf_label = label[rows, clf_pick]
    clf_acc = float(clf_label.mean())
    if abs(clf_acc - float(hv["classifier_only_pointwise_acc"])) > 5.1e-7:
        raise Discrepancy(f"{tid}: re-run classifier accuracy {clf_acc} != saved {hv['classifier_only_pointwise_acc']}")
    ok(f"classifier-alone accuracy re-run on all {n_obs} observations = results/hmm_vs_classifier_studenttest.csv ({clf_acc:.6f})")

    stages: dict[str, dict] = {
        "nearest": stage_block(STAGE_LABELS["nearest"], stage_flags(label[rows, near_pick], twin_sig[rows, near_pick]), shown),
        "classifier": stage_block(STAGE_LABELS["classifier"], stage_flags(clf_label, twin_sig[rows, clf_pick]), shown),
    }
    ok(f"{n_obs} observations, {K} candidates each; nearest road = candidate_rank 0")

    full = len(parsed["network"]) < NETWORK_ARC_CAP
    out: dict = {
        "schema_version": SCHEMA_VERSION,
        "id": tid,
        "level": "full" if full else "points",
        "n_total": n_obs,
        "n_shown": len(shown),
        "step": shown[1] - shown[0] if len(shown) > 1 else 1,
        "stage_order": ["nearest", "classifier"],
        "codes": {"ok": 0, "wrong": 1, "wrong_reverse_twin": 2},
        "scoring": SCORING,
    }
    pick_hmm: np.ndarray | None = None

    if full:
        geo = TripGeometry(tid, parsed, trip, mats)
        g, ends, coords = rebuild_graph(geo)
        ids = mats["candidate_arc_id"]
        order = np.argsort(-prob, axis=1, kind="stable")
        # The project sorts candidates by probability, highest first, before decoding.
        cands = [[(int(ids[o, r]), float(prob[o, r]), float(mats["perp_dist"][o, r])) for r in order[o]] for o in range(n_obs)]
        t0 = trip[trip["candidate_rank"] == 0].sort_values("obs_idx")
        scale = 111194.93 / cfg.METERS_PER_DEG_LAT
        gc = (t0["speed_mps"] * np.maximum(t0["delta_t"], 0.1)).to_numpy() * scale
        gc[0] = 0.0
        route_ids = {int(a) for a in ids[label == 1]}
        dist = GraphDistanceIndex(g)
        ctx = {
            "trip_id": tid, "candidates_per_t": cands, "timesteps": list(range(n_obs)), "gc_dist": gc,
            "arc_endpoints": ends, "dist_index": dist, "G": g, "route_arcs": route_ids, "model_name": "tuned",
        }
        r = decode_viterbi(ctx)
        hmm_seq = [int(a) for a in r["predicted_arc_ids"]]
        clf_seq = [int(ids[o, clf_pick[o]]) for o in range(n_obs)]
        near_seq = [int(ids[o, 0]) for o in range(n_obs)]
        if [int(a) for a in r["classifier_only_arc_ids"]] != clf_seq:
            raise Discrepancy(f"{tid}: classifier sequence differs between the story build and decode_viterbi")

        def close(a: float, b: float, what: str, tol: float = 1e-6) -> None:
            if abs(a - b) > tol:
                raise Discrepancy(f"{tid}: re-run {what} {a} != saved {b}")

        close(r["pointwise_accuracy"], float(hv["hmm_pointwise_acc"]), "HMM accuracy", 5e-7)
        close(r["route_continuity_pct"], float(hv["hmm_continuity_pct"]), "continuity after repair")
        close(r["pre_repair_route_continuity_pct"], float(hv["pre_repair_hmm_continuity_pct"]), "continuity before repair")
        close(r["classifier_only_route_continuity_pct"], float(hv["classifier_only_continuity_pct"]), "classifier-only continuity")
        close(r["n_gaps_repaired"], int(hv["n_gaps_repaired"]), "gaps repaired", 0)
        close(r["n_gaps_unrepairable"], int(hv["n_gaps_unrepairable"]), "gaps unrepairable", 0)
        ok(f"HMM re-run on the rebuilt graph = saved: accuracy {r['pointwise_accuracy']:.6f}, continuity {r['route_continuity_pct']:.4f}% after and "
           f"{r['pre_repair_route_continuity_pct']:.4f}% before repair, gaps repaired {r['n_gaps_repaired']}, unrepairable {r['n_gaps_unrepairable']}")
        ok(f"classifier-alone continuity re-run = saved ({r['classifier_only_route_continuity_pct']:.4f}%)")

        truth_rev = {(v, u) for u, v in geo.truth}
        truth_set = set(geo.truth)

        def coords_of(a: int) -> tuple[tuple[float, float], tuple[float, float]]:
            u, v = ends[a]
            return coords[u], coords[v]

        def twin_geo(a: int) -> bool:
            c = coords_of(a)
            return c not in truth_set and c in truth_rev

        lab_of = {int(ids[o, r]): int(label[o, r]) for o in range(n_obs) for r in range(K)}
        hmm_label = np.array([lab_of[a] for a in hmm_seq])
        hmm_flags = stage_flags(hmm_label, np.array([twin_geo(a) for a in hmm_seq]))
        wrong = int((hmm_flags != 0).sum())
        close(wrong, int(da["wrong_points"]), "wrong points", 0)
        close(round((hmm_flags == 2).sum() / max(1, wrong), 4), float(da["wrong_that_are_reverse_twin"]), "reverse-twin share", 5e-5)
        runs = [len(x) for x in "".join("1" if f else "0" for f in hmm_flags).split("0") if x]
        close(max(runs) if runs else 0, int(da["longest_wrong_run"]), "longest wrong run", 0)
        close(len(runs), int(da["wrong_runs"]), "number of wrong runs", 0)
        ok(f"HMM wrong points ({wrong}), reverse-twin share ({(hmm_flags == 2).sum() / max(1, wrong):.4f}), wrong runs ({len(runs)}) and longest run ({max(runs) if runs else 0}) = results/direction_error_analysis.csv")

        # The signature rule used for nearest and classifier flags must agree with the geometric rule where both can be computed.
        clf_geo = np.array([twin_geo(a) for a in clf_seq])
        clf_sig = twin_sig[rows, clf_pick]
        wrong_clf = clf_label == 0
        mism = int(((clf_geo != clf_sig) & wrong_clf).sum())
        if mism > max(1, int(0.005 * wrong_clf.sum())):
            raise Discrepancy(f"{tid}: twin signature rule disagrees with geometry on {mism} of {int(wrong_clf.sum())} wrong classifier picks")
        ok(f"reverse-twin signature rule vs geometry on the {int(wrong_clf.sum())} wrong classifier picks: {mism} disagreements")

        repaired, hmm_at_repair = repair_with_index(hmm_seq, g, ends, dist)
        if repaired != [int(a) for a in r["repaired_route_arc_ids"]]:
            raise Discrepancy(f"{tid}: repaired route differs between the story build and decode_viterbi")
        saved_route = [(tuple(u), tuple(v)) for u, v in geo.pred]
        if [coords_of(a) for a in repaired] != [(u, v) for u, v in saved_route]:
            raise Discrepancy(f"{tid}: re-run repaired route is not the red route of the saved map")
        ok(f"repaired route ({len(repaired)} arcs) equals the saved PathSnap route in results/maps arc for arc")

        nodes = NodeTable()

        def route_block(seq: list[int]) -> dict:
            flat = []
            for a in seq:
                u, v = coords_of(a)
                flat += [nodes.add(u), nodes.add(v)]
            return {"arcs": flat, "n_arcs": len(seq)}

        hmm_arcs, hmm_at = dedupe(hmm_seq)
        near_arcs, near_at = dedupe(near_seq)
        clf_arcs, clf_at = dedupe(clf_seq)
        stages["hmm"] = stage_block(STAGE_LABELS["hmm"], hmm_flags, shown)
        stages["repair"] = stage_block(STAGE_LABELS["repair"], hmm_flags, shown)
        for name, seq, arcs_at, cont in (
            ("nearest", near_arcs, near_at, continuity(near_seq, ends)),
            ("classifier", clf_arcs, clf_at, r["classifier_only_route_continuity_pct"]),
            ("hmm", hmm_arcs, hmm_at, r["pre_repair_route_continuity_pct"]),
            ("repair", repaired, hmm_at_repair, r["route_continuity_pct"]),
        ):
            stages[name]["continuity_pct"] = round(float(cont), 4)
            stages[name]["route"] = route_block(seq)
            stages[name]["at"] = [int(arcs_at[i]) for i in shown]
        out["stage_order"] = ["nearest", "classifier", "hmm", "repair"]
        pick_hmm = np.array([[int(ids[o, r_]) for r_ in range(K)].index(hmm_seq[o]) for o in range(n_obs)])
        out["nodes"] = {"lat": nodes.lat, "lon": nodes.lon}
        cand_geo = (ends, coords, nodes)
    else:
        cand_geo = None

    # Decision inspector: about every 10th shown fix, at least 40 per trip.
    stride = max(1, min(10, len(shown) // 40))
    fixes = shown[::stride]
    emis = np.maximum(prob * np.exp(-(mats["perp_dist"] ** 2) / (2 * cfg.HMM_SIGMA_M**2)), 1e-6)
    insp = []
    for o in fixes:
        item = {
            "prob": [round(float(x), 4) for x in prob[o]],
            "emission": [sig6(float(x)) for x in emis[o]],
            "dist_m": [float(x) for x in mats["perp_dist"][o]],
            "on_route": [int(x) for x in label[o]],
            "reverse_of_route": [int(x) for x in twin_sig[o]],
            "pick_classifier": int(clf_pick[o]),
        }
        if cand_geo is not None and pick_hmm is not None:
            ends_, coords_, nodes_ = cand_geo
            us, vs = [], []
            for r_ in range(K):
                u, v = ends_[int(mats["candidate_arc_id"][o, r_])]
                us.append(nodes_.add(coords_[u]))
                vs.append(nodes_.add(coords_[v]))
            item["pick_hmm"] = int(pick_hmm[o])
            item["u"], item["v"] = us, vs
        insp.append(item)
    if cand_geo is not None:
        out["nodes"] = {"lat": cand_geo[2].lat, "lon": cand_geo[2].lon}
    out["stages"] = stages
    out["inspector"] = {
        "k": K, "sigma_m": cfg.HMM_SIGMA_M, "beta_m": cfg.HMM_BETA_M, "emission_formula": EMISSION_FORMULA,
        "fixes": fixes, "cands": insp,
    }
    out["verification"] = checks
    return out


def build_all() -> dict[str, str]:
    hv = {r["trip_id"]: r for r in read_csv("hmm_vs_classifier_studenttest.csv")}
    da = {r["trip_id"]: r for r in read_csv("direction_error_analysis.csv") if r["partition"] == "student_test"}
    te = score_test_features()
    files: dict[str, str] = {}
    for tid in sorted(hv):
        trip = te[te["trip_id"] == tid].reset_index(drop=True)
        doc = build_story_trip(tid, trip, hv[tid], da[tid])
        text = dumps(doc)
        if len(text.encode()) > MAX_STORY_BYTES:
            raise Discrepancy(f"story/{tid}.json is {len(text.encode())} bytes, over {MAX_STORY_BYTES}")
        files[f"story/{tid}.json"] = text
    mean = float(np.mean([json.loads(t)["stages"]["classifier"]["accuracy"] for t in files.values()]))
    if abs(mean * 100 - 86.3226) > 5e-4:
        raise Discrepancy(f"mean classifier accuracy over the ten trips {mean * 100:.4f} != 86.3226 (README 86.3)")
    return files


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Build the story data (per-stage per-fix results and decision inspector).")
    ap.add_argument("--check", action="store_true", help="do not write; exit 1 if the files on disk differ from a fresh build")
    args = ap.parse_args(argv)
    out = OUT  # fixed location inside the repository: no user-supplied path reaches the file system
    try:
        files = build_all()
    except Discrepancy as e:
        print(f"DISCREPANCY: {e}", file=sys.stderr)
        return 2
    if args.check:
        disk = {p.relative_to(out).as_posix() for p in (out / "story").glob("*.json")}
        bad = sorted(set(files) ^ disk) + [rel for rel, text in files.items() if (out / rel).exists() and (out / rel).read_text(encoding="utf-8") != text]
        print("up to date" if not bad else f"out of date: {bad}")
        return 1 if bad else 0
    for rel, text in files.items():
        p = out / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
    print(f"wrote {len(files)} files, {sum(len(t.encode()) for t in files.values()):,} bytes to {out / 'story'}")
    for rel, text in sorted(files.items()):
        print(f"  {rel:24s} {len(text.encode()):>9,}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
