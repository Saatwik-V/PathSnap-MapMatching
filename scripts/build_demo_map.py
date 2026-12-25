"""
Builds a self-contained, offline, CDN-free HTML viewer for ONE real trip: raw GPS points versus the route PathSnap
snapped them to, versus the reference route.

    python scripts/build_demo_map.py --trip 00000007 --out docs/demo/pathsnap_demo_trip_00000007.html
    make demo-map                     # same thing, default trip

Where the data comes from (nothing is invented, nothing needs the course dataset):
  * geometry  : the Folium maps the authors already generated and committed in results/maps/trip_<id>_map.html
                (raw GPS sample, road network, reference route, PathSnap predicted route)
  * numbers   : results/hmm_vs_classifier_studenttest.csv and results/direction_error_analysis.csv

The viewer is plain HTML + canvas + a few lines of JavaScript; it needs no internet and no map tiles.
In the browser each predicted arc is compared with the reference arcs and coloured: on the reference route,
same street but the OPPOSITE direction (the main error source), or not on the reference route at all.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys

import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import pathsnap_config as cfg

NETWORK_COLOR, TRUTH_COLOR, PRED_COLOR = "#999999", "#2ca02c", "#d62728"  # the colours used by visualisations/folium_map.py
_POLY = re.compile(r"L\.polyline\(\s*(\[.*?\]),\s*\{(.*?)\}\s*\)", re.S)
_MARKER = re.compile(r"L\.circleMarker\(\s*\[\s*([-\d.eE+]+)\s*,\s*([-\d.eE+]+)\s*\]")
_TIP = re.compile(r"Obs #(\d+)<br>Time:\s*([-\d.eE+]+)s<br>Speed:\s*([-\d.eE+]+)\s*m/s")


def parse_folium_map(html: str) -> dict:
    """Extracts road network segments, reference arcs, predicted arcs and sampled GPS points from a Folium export."""
    layers: dict[str, list] = {}
    for coords_txt, opts in _POLY.findall(html):
        color = re.search(r'"color":\s*"(#[0-9a-fA-F]{6})"', opts)
        if not color:
            continue
        layers[color.group(1).lower()] = json.loads(coords_txt)
    missing = [n for n, c in (("network", NETWORK_COLOR), ("reference", TRUTH_COLOR), ("prediction", PRED_COLOR)) if c not in layers]
    if missing:
        raise ValueError(f"folium map is missing layers: {missing}")
    markers = [(float(a), float(b)) for a, b in _MARKER.findall(html)]
    tips = _TIP.findall(html)
    if len(markers) != len(tips):
        raise ValueError("GPS marker / tooltip count mismatch")
    gps = [[lat, lon, int(i), float(t), float(s)] for (lat, lon), (i, t, s) in zip(markers, tips, strict=True)]

    def as_arcs(flat):  # Folium layers store u,v,u,v,... for consecutive arcs
        if len(flat) % 2:
            raise ValueError("odd number of points in an arc polyline")
        return [[flat[i], flat[i + 1]] for i in range(0, len(flat), 2)]

    return {
        "network": layers[NETWORK_COLOR],  # list of [[lat,lon],[lat,lon]] segments
        "reference": as_arcs(layers[TRUTH_COLOR]),
        "predicted": as_arcs(layers[PRED_COLOR]),
        "gps": gps,
    }


def trip_stats(trip: str) -> dict:
    hv = pd.read_csv(os.path.join(cfg.RESULTS_DIR, "hmm_vs_classifier_studenttest.csv"), dtype={"trip_id": str}).set_index("trip_id")
    da = pd.read_csv(os.path.join(cfg.RESULTS_DIR, "direction_error_analysis.csv"), dtype={"trip_id": str})
    da = da[(da.partition == "student_test") & (da.trip_id == trip)]
    if trip not in hv.index or da.empty:
        raise ValueError(f"trip {trip} is not a student-test trip with saved results")
    h, d = hv.loc[trip], da.iloc[0]
    return {
        "gps_points": int(h.n_timesteps),
        "classifier_only_accuracy": float(h.classifier_only_pointwise_acc),
        "pathsnap_accuracy": float(h.hmm_pointwise_acc),
        "direction_agnostic_accuracy": float(d.direction_agnostic_top1),
        "wrong_points": int(d.wrong_points),
        "wrong_reverse_twin_share": float(d.wrong_that_are_reverse_twin),
        "classifier_only_continuity": float(h.classifier_only_continuity_pct),
        "pre_repair_continuity": float(h.pre_repair_hmm_continuity_pct),
        "continuity": float(h.hmm_continuity_pct),
        "gaps_repaired": int(h.n_gaps_repaired),
        "gaps_unrepairable": int(h.n_gaps_unrepairable),
    }


def build(trip: str, out: str) -> dict:
    src = os.path.join(cfg.MAPS_DIR, f"trip_{trip}_map.html")
    if not os.path.isfile(src):
        raise FileNotFoundError(f"{src} not found; available: {sorted(f for f in os.listdir(cfg.MAPS_DIR) if f.startswith('trip_'))}")
    with open(src, encoding="utf-8") as f:
        data = parse_folium_map(f.read())
    data["trip"] = trip
    data["stats"] = trip_stats(trip)
    data["source"] = f"results/maps/trip_{trip}_map.html"
    lat0 = sum(p[0] for p in data["gps"]) / len(data["gps"])
    if not math.isfinite(lat0):
        raise ValueError("bad GPS data")
    payload = json.dumps(data, separators=(",", ":"))
    html = TEMPLATE.replace("/*__DATA__*/null", payload).replace("__TRIP__", trip)
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        f.write(html)
    return {"out": out, "bytes": len(html.encode()), **{k: len(data[k]) for k in ("network", "reference", "predicted", "gps")}}


TEMPLATE = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>PathSnap demo - trip __TRIP__</title>
<style>
  :root { --bg:#0a1020; --panel:#111a2e; --line:#223049; --ink:#e8eefc; --mute:#93a4c3; --net:#33445f; --ref:#34d399; --ok:#fb923c; --rev:#e879f9; --off:#f43f5e; --gps:#38bdf8; }
  * { box-sizing:border-box; }
  html,body { margin:0; height:100%; background:var(--bg); color:var(--ink); font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }
  .app { display:grid; grid-template-columns:1fr 340px; height:100%; }
  @media (max-width:820px){ .app{ grid-template-columns:1fr; grid-template-rows:62vh auto; height:auto; } }
  .stage { position:relative; min-height:320px; background:radial-gradient(1200px 700px at 30% 20%, #0f1a33 0%, var(--bg) 70%); overflow:hidden; }
  canvas { position:absolute; inset:0; width:100%; height:100%; cursor:grab; touch-action:none; }
  canvas.drag { cursor:grabbing; }
  .badge { position:absolute; left:14px; top:12px; padding:8px 12px; background:rgba(17,26,46,.82); border:1px solid var(--line); border-radius:12px; backdrop-filter:blur(6px); }
  .badge b { font-size:15px; letter-spacing:.2px; } .badge span { color:var(--mute); display:block; font-size:12px; }
  .zoom { position:absolute; right:14px; top:12px; display:flex; flex-direction:column; gap:6px; }
  button { font:inherit; color:var(--ink); background:var(--panel); border:1px solid var(--line); border-radius:10px; padding:6px 11px; cursor:pointer; }
  button:hover { border-color:#3b82f6; } button:focus-visible { outline:2px solid #60a5fa; outline-offset:2px; }
  .tip { position:absolute; pointer-events:none; padding:6px 9px; background:rgba(8,12,24,.95); border:1px solid var(--line); border-radius:8px; font-size:12px; display:none; white-space:nowrap; }
  .scale { position:absolute; left:14px; bottom:12px; font-size:12px; color:var(--mute); }
  .scale i { display:block; height:4px; border:2px solid var(--mute); border-top:none; margin-bottom:3px; }
  aside { background:var(--panel); border-left:1px solid var(--line); padding:16px 16px 22px; overflow:auto; }
  @media (max-width:820px){ aside{ border-left:none; border-top:1px solid var(--line);} }
  h1 { font-size:18px; margin:0 0 2px; } .sub { color:var(--mute); font-size:12.5px; margin-bottom:12px; }
  .grid { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin:10px 0 6px; }
  .card { background:#0d1527; border:1px solid var(--line); border-radius:12px; padding:9px 11px; }
  .card .v { font-size:22px; font-weight:650; font-variant-numeric:tabular-nums; } .card .k { color:var(--mute); font-size:11.5px; }
  .card.hi { border-color:#2dd4bf55; } .card.warn { border-color:#e879f955; }
  h2 { font-size:12px; letter-spacing:.09em; text-transform:uppercase; color:var(--mute); margin:16px 0 6px; font-weight:600; }
  label { display:flex; align-items:center; gap:9px; padding:4px 0; cursor:pointer; user-select:none; }
  .sw { width:22px; height:6px; border-radius:3px; display:inline-block; } .dot { width:10px; height:10px; border-radius:50%; background:var(--gps); display:inline-block; margin:0 6px; }
  input[type=range]{ width:100%; accent-color:#38bdf8; }
  .row { display:flex; gap:8px; align-items:center; } .row .grow { flex:1; }
  .note { color:var(--mute); font-size:12px; margin-top:12px; } .note b{ color:var(--ink); font-weight:600; }
  code { background:#0d1527; padding:1px 5px; border-radius:5px; font-size:12px; }
</style>
</head>
<body>
<div class="app">
  <div class="stage" id="stage">
    <canvas id="cv" aria-label="Map of the GPS points, the reference route and the PathSnap route"></canvas>
    <div class="badge"><b>PathSnap &middot; trip __TRIP__</b><span>noisy GPS &rarr; the road route the vehicle drove</span></div>
    <div class="zoom"><button id="zin" aria-label="Zoom in">+</button><button id="zout" aria-label="Zoom out">&minus;</button><button id="fit" aria-label="Fit trip">&#9635;</button><button id="mist" aria-label="Jump to a mistake" title="Jump to a mistake">!</button></div>
    <div class="scale" id="scale"></div>
    <div class="tip" id="tip"></div>
  </div>
  <aside>
    <h1>One real trip, scored</h1>
    <div class="sub" id="sub"></div>
    <div class="grid" id="cards"></div>
    <h2>Layers</h2>
    <label><input type="checkbox" id="l_net" checked><span class="sw" style="background:var(--net)"></span>Road network</label>
    <label><input type="checkbox" id="l_ref" checked><span class="sw" style="background:var(--ref)"></span>Reference route (ground truth)</label>
    <label><input type="checkbox" id="l_pred" checked><span class="sw" style="background:linear-gradient(90deg,var(--ok) 0 33%,var(--rev) 33% 66%,var(--off) 66%)"></span>PathSnap route</label>
    <label><input type="checkbox" id="l_gps" checked><span class="dot"></span>Raw GPS points</label>
    <h2>Replay the drive</h2>
    <div class="row"><button id="play" aria-label="Play or pause">&#9654; Play</button><input class="grow" type="range" id="seek" min="0" value="0"><span id="seekv" style="min-width:64px;text-align:right;color:var(--mute)"></span></div>
    <h2>PathSnap route, arc by arc</h2>
    <div id="legend"></div>
    <div class="note" id="note"></div>
  </aside>
</div>
<script>
"use strict";
const D = /*__DATA__*/null;
const S = D.stats;
const cv = document.getElementById("cv"), ctx = cv.getContext("2d"), tip = document.getElementById("tip");
const $ = id => document.getElementById(id);
const pct = (x, d=1) => (x*100).toFixed(d) + "%";

// ---- local flat projection (same idea as the pipeline: metres around the trip's own latitude) ----
const lat0 = D.gps.reduce((a, p) => a + p[0], 0) / D.gps.length, lon0 = D.gps.reduce((a, p) => a + p[1], 0) / D.gps.length;
const KY = 111139, KX = 111139 * Math.cos(lat0 * Math.PI / 180);
const prj = (lat, lon) => [(lon - lon0) * KX, -(lat - lat0) * KY];               // x east, y down (canvas)
const key = p => p[0].toFixed(6) + "," + p[1].toFixed(6);

// ---- classify every predicted arc against the reference arcs (done here, from the two polylines) ----
const refSet = new Set(D.reference.map(a => key(a[0]) + ">" + key(a[1])));
const cls = D.predicted.map(a => {
  const f = key(a[0]) + ">" + key(a[1]), r = key(a[1]) + ">" + key(a[0]);
  return refSet.has(f) ? 0 : (refSet.has(r) ? 1 : 2);
});
const counts = [0, 0, 0]; cls.forEach(c => counts[c]++);
const COL = ["#fb923c", "#e879f9", "#f43f5e"], NAME = ["On the reference route", "Same street, opposite direction", "Not on the reference route"];

// ---- pre-project geometry once ----
const net = D.network.map(s => [prj(...s[0]), prj(...s[1])]);
const ref = D.reference.map(a => [prj(...a[0]), prj(...a[1])]);
const pred = D.predicted.map(a => [prj(...a[0]), prj(...a[1])]);
const gps = D.gps.map(p => ({ xy: prj(p[0], p[1]), i: p[2], t: p[3], v: p[4] }));

// ---- view state ----
let W = 0, H = 0, DPR = 1, scale = 1, ox = 0, oy = 0, hover = -1, playing = false, shown = gps.length;
const onoff = { net: true, ref: true, pred: true, gps: true };
function bounds() {
  let a = [1e18, 1e18, -1e18, -1e18];
  const eat = p => { a = [Math.min(a[0], p[0]), Math.min(a[1], p[1]), Math.max(a[2], p[0]), Math.max(a[3], p[1])]; };
  gps.forEach(g => eat(g.xy)); ref.forEach(s => { eat(s[0]); eat(s[1]); }); pred.forEach(s => { eat(s[0]); eat(s[1]); });
  return a;
}
const B = bounds();
function fit() {
  const pad = 70, bw = Math.max(B[2] - B[0], 50), bh = Math.max(B[3] - B[1], 50);
  scale = Math.min((W - pad * 2) / bw, (H - pad * 2) / bh);
  ox = W / 2 - ((B[0] + B[2]) / 2) * scale; oy = H / 2 - ((B[1] + B[3]) / 2) * scale; draw();
}
const X = p => p[0] * scale + ox, Y = p => p[1] * scale + oy;
function resize() {
  const r = cv.parentElement.getBoundingClientRect(); DPR = window.devicePixelRatio || 1;
  W = r.width; H = r.height; cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR); ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
function path(segs, color, w, dash, alpha) {
  ctx.beginPath(); ctx.strokeStyle = color; ctx.lineWidth = w; ctx.globalAlpha = alpha == null ? 1 : alpha; ctx.setLineDash(dash || []);
  for (const s of segs) { ctx.moveTo(X(s[0]), Y(s[0])); ctx.lineTo(X(s[1]), Y(s[1])); }
  ctx.stroke(); ctx.globalAlpha = 1; ctx.setLineDash([]);
}
function draw() {
  ctx.clearRect(0, 0, W, H); ctx.lineCap = "round"; ctx.lineJoin = "round";
  if (onoff.net) path(net, "#33445f", 1.2, null, .9);
  if (onoff.ref) { path(ref, "#34d399", Math.max(5, scale * 7), null, .30); path(ref, "#34d399", 2.2, null, .95); }
  if (onoff.gps) {
    ctx.fillStyle = "rgba(56,189,248,.85)";
    const r = scale > 1 ? 3.2 : 2;
    for (let k = 0; k < shown; k++) { const g = gps[k]; ctx.beginPath(); ctx.arc(X(g.xy), Y(g.xy), r, 0, 6.2832); ctx.fill(); }
    if (shown > 0 && shown < gps.length) { const g = gps[shown - 1]; ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(X(g.xy), Y(g.xy), 7, 0, 6.2832); ctx.stroke(); }
  }
  if (onoff.pred) for (let c = 2; c >= 0; c--) path(pred.filter((_, k) => cls[k] === c), COL[c], c === 0 ? 2.6 : 4, c === 0 ? [7, 5] : null, 1);
  if (hover >= 0) { const g = gps[hover]; ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(X(g.xy), Y(g.xy), 6, 0, 6.2832); ctx.stroke(); }
  // scale bar
  const target = 100, m = target / scale, mag = Math.pow(10, Math.floor(Math.log10(m))), nice = [1, 2, 5, 10].map(f => f * mag).find(v => v >= m * 0.7) || mag * 10;
  $("scale").innerHTML = '<i style="width:' + (nice * scale).toFixed(0) + 'px"></i>' + (nice >= 1000 ? (nice / 1000) + " km" : nice + " m");
}

// ---- interaction: drag, wheel, pinch via pointer events ----
const ptrs = new Map(); let last = null;
cv.addEventListener("pointerdown", e => { cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); cv.classList.add("drag"); last = null; });
cv.addEventListener("pointerup", e => { ptrs.delete(e.pointerId); cv.classList.remove("drag"); last = null; });
cv.addEventListener("pointercancel", e => { ptrs.delete(e.pointerId); cv.classList.remove("drag"); });
cv.addEventListener("pointermove", e => {
  const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
  if (ptrs.has(e.pointerId)) {
    const prev = ptrs.get(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptrs.size === 1) { ox += e.clientX - prev[0]; oy += e.clientY - prev[1]; draw(); }
    else if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (last) zoomAt((a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top, d / last); last = d;
    }
    return;
  }
  let best = -1, bd = 10;
  if (onoff.gps) for (let k = 0; k < shown; k++) { const d = Math.hypot(X(gps[k].xy) - mx, Y(gps[k].xy) - my); if (d < bd) { bd = d; best = k; } }
  if (best !== hover) { hover = best; draw(); }
  if (best >= 0) { const g = gps[best]; tip.style.display = "block"; tip.style.left = Math.min(mx + 14, W - 170) + "px"; tip.style.top = (my + 14) + "px";
    tip.innerHTML = "GPS point #" + g.i + "<br>t = " + g.t + " s &middot; speed " + g.v.toFixed(1) + " m/s"; } else tip.style.display = "none";
});
function zoomAt(mx, my, f) { const s2 = Math.min(Math.max(scale * f, 0.02), 60); f = s2 / scale; ox = mx - (mx - ox) * f; oy = my - (my - oy) * f; scale = s2; draw(); }
cv.addEventListener("wheel", e => { e.preventDefault(); const r = cv.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
cv.addEventListener("dblclick", fit);
// ---- "jump to a mistake": cluster the arcs that are not on the reference route in 200 m cells, biggest cluster first ----
const cells = new Map();
pred.forEach((s, k) => { if (cls[k] === 0) return; const m = [(s[0][0] + s[1][0]) / 2, (s[0][1] + s[1][1]) / 2], id = Math.floor(m[0] / 200) + "," + Math.floor(m[1] / 200);
  const c = cells.get(id) || { n: 0, x: 0, y: 0 }; c.n++; c.x += m[0]; c.y += m[1]; cells.set(id, c); });
const mistakes = [...cells.values()].sort((a, b) => b.n - a.n).map(c => [c.x / c.n, c.y / c.n]);
let mi = 0;
function jumpToMistake(i) { if (!mistakes.length) return; const m = mistakes[i % mistakes.length]; scale = 1.6; ox = W / 2 - m[0] * scale; oy = H / 2 - m[1] * scale; draw(); }
$("mist").onclick = () => { jumpToMistake(mi++); };
if (location.hash === "#mistake") { setTimeout(() => jumpToMistake(0), 0); }
$("zin").onclick = () => zoomAt(W / 2, H / 2, 1.5); $("zout").onclick = () => zoomAt(W / 2, H / 2, 1 / 1.5); $("fit").onclick = fit;
[["net", "l_net"], ["ref", "l_ref"], ["pred", "l_pred"], ["gps", "l_gps"]].forEach(([k, id]) => $(id).onchange = e => { onoff[k] = e.target.checked; draw(); });

// ---- replay ----
const seek = $("seek"); seek.max = gps.length; seek.value = gps.length;
function setShown(n) { shown = n; seek.value = n; $("seekv").textContent = n + " / " + gps.length; draw(); }
seek.oninput = () => { playing = false; $("play").innerHTML = "&#9654; Play"; setShown(+seek.value); };
let raf = 0, t0 = 0;
function step(ts) { if (!playing) return; if (!t0) t0 = ts; const n = Math.min(gps.length, Math.floor((ts - t0) / 25)); setShown(n); if (n >= gps.length) { playing = false; $("play").innerHTML = "&#9654; Replay"; return; } raf = requestAnimationFrame(step); }
$("play").onclick = () => { if (playing) { playing = false; $("play").innerHTML = "&#9654; Play"; return; } playing = true; t0 = 0; $("play").innerHTML = "&#10074;&#10074; Pause"; setShown(0); raf = requestAnimationFrame(step); };

// ---- side panel ----
$("sub").textContent = "Real student-test trip, " + S.gps_points.toLocaleString() + " GPS points (" + gps.length + " drawn). Numbers are from the saved result files.";
const cards = [
  ["hi", pct(S.pathsnap_accuracy), "PathSnap pointwise accuracy"], ["", pct(S.classifier_only_accuracy), "classifier alone"],
  ["", S.continuity.toFixed(1) + "%", "route continuity (connected, not 'correct')"], ["", S.classifier_only_continuity.toFixed(1) + "%", "continuity, classifier alone"],
  ["warn", pct(S.direction_agnostic_accuracy), "accuracy if direction is ignored"], ["warn", pct(S.wrong_reverse_twin_share, 0), "of the " + S.wrong_points + " wrong points sit on the opposite-direction twin"],
];
$("cards").innerHTML = cards.map(c => '<div class="card ' + c[0] + '"><div class="v">' + c[1] + '</div><div class="k">' + c[2] + "</div></div>").join("");
$("legend").innerHTML = [0, 1, 2].map(c => '<label style="cursor:default"><span class="sw" style="background:' + COL[c] + '"></span>' + NAME[c] + " <b style=\"margin-left:auto\">" + counts[c] + "</b></label>").join("");
$("note").innerHTML = "Colours are computed in your browser by comparing each arc of the PathSnap route with the reference arcs (" + pred.length + " arcs, including " + S.gaps_repaired + " repaired gaps in the decode).<br><br>" +
  "<b>Reading it honestly:</b> pointwise accuracy means the predicted road is <i>somewhere on</i> the reference route; it does not check timing. Continuity only says consecutive roads connect. Magenta shows the main failure: the right street driven the wrong way. Geometry is taken from <code>" + D.source + "</code>; the GPS dots are a sample of the track (at most 500).";
window.addEventListener("resize", () => { resize(); fit(); });
resize(); setShown(gps.length); fit();
</script>
</body>
</html>
"""


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--trip", default="00000007")
    ap.add_argument("--out", default=None)
    a = ap.parse_args()
    out = a.out or os.path.join(cfg.REPO_ROOT, "docs", "demo", f"pathsnap_demo_trip_{a.trip}.html")
    info = build(a.trip, out)
    print(f"Wrote {info['out']} ({info['bytes'] / 1024:.0f} KiB): {info['network']} network segments, {info['reference']} reference arcs, "
          f"{info['predicted']} predicted arcs, {info['gps']} GPS points")
    return 0


if __name__ == "__main__":
    sys.exit(main())
