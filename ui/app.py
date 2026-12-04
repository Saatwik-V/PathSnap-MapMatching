"""
PathSnap Evaluator Dashboard - Laptop 2 (Client UI)
Author: Uttam
"""

import os
import requests
import streamlit as st
import pandas as pd
import streamlit.components.v1 as components
import sys

# Ensure local imports work
sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
from visualisations.folium_map import build_trip_map

st.set_page_config(
    page_title="PathSnap | Evaluator Portal",
    page_icon="🗺️",
    layout="wide"
)

# Header
st.title("🗺️ PathSnap: Map-Matching & Route Reconstruction")
st.caption("PES University | UE24CS352A Machine Learning Hackathon | Evaluator Portal")

# Sidebar Configuration
st.sidebar.header("🔌 Server Connection")
api_base_url = st.sidebar.text_input(
    "Laptop 1 API Base URL",
    value="http://localhost:8000",
    help="Enter the IP of Laptop 1 running FastAPI (e.g., http://192.168.1.15:8000)"
)

# Check Connection
is_connected = False
try:
    health_resp = requests.get(f"{api_base_url}/health", timeout=2)
    if health_resp.status_code == 200:
        st.sidebar.success("✅ Connected to Laptop 1 API")
        is_connected = True
    else:
        st.sidebar.warning("⚠️ API reached but status not 200")
except Exception:
    st.sidebar.error("❌ Cannot reach Laptop 1 API. Ensure uvicorn is running.")

# Fetch Trips -- the list always comes from GET /trips; nothing is hardcoded here.
available_trips = []
if is_connected:
    try:
        trips_resp = requests.get(f"{api_base_url}/trips", timeout=5)
        if trips_resp.status_code == 200:
            available_trips = trips_resp.json().get("trips", [])
        else:
            st.error(f"Could not load the trip list from the API: {trips_resp.text}")
    except Exception as e:
        st.error(f"Could not load the trip list from the API: {e}")

if not available_trips:
    st.info("Waiting for Laptop 1: enter its address in the sidebar once the API is running. The ten evaluation trips load from the API.")
    st.stop()

# Main Area Controls
col_ctrl1, col_ctrl2 = st.columns([3, 1])
with col_ctrl1:
    selected_trip = st.selectbox(
        "Select an Evaluation Trip to Reconstruct:",
        options=available_trips,
        index=0
    )
with col_ctrl2:
    st.write("")
    st.write("")
    evaluate_button = st.button("🚀 Snap Route & Evaluate", type="primary", use_container_width=True)

# Evaluation Execution
if evaluate_button:
    with st.spinner(f"Running inference on Laptop 1 for Trip {selected_trip}..."):
        try:
            pred_resp = requests.post(f"{api_base_url}/predict/{selected_trip}", timeout=60)
            if pred_resp.status_code == 200:
                data = pred_resp.json()
                metrics = data.get("metrics", data)  # supports flat or nested {"metrics": {...}} response shapes
                predicted_arc_ids = data.get("predicted_route", {}).get("arc_ids", data.get("predicted_arc_ids", []))

                # Live trip scorecards
                st.markdown("""
                <style>
                .ps-card {
                    background: #172334;
                    color: #f5f8fc;
                    border: 1px solid #34465c;
                    border-top: 3px solid var(--accent);
                    border-radius: 14px;
                    padding: 15px 18px;
                    min-height: 112px;
                    box-sizing: border-box;
                    animation: ps-enter 260ms ease-out both;
                    transition: transform 150ms ease, border-color 150ms ease;
                }
                .ps-card:hover {
                    transform: translateY(-3px);
                    border-color: var(--accent);
                }
                .ps-label { color: #c9d5e3; font-size: 0.88rem; }
                .ps-value {
                    margin: 4px 0 9px;
                    font-size: clamp(1.5rem, 2.5vw, 2.25rem);
                    font-weight: 650;
                    font-variant-numeric: tabular-nums;
                    line-height: 1.1;
                }
                .ps-track {
                    height: 4px;
                    background: #35455a;
                    border-radius: 4px;
                    overflow: hidden;
                }
                .ps-fill {
                    height: 100%;
                    background: var(--accent);
                    transform-origin: left;
                    animation: ps-fill 450ms ease-out both;
                }
                @keyframes ps-enter {
                    from { opacity: 0; transform: translateY(5px); }
                    to { opacity: 1; transform: translateY(0); }
                }
                @keyframes ps-fill { from { transform: scaleX(0); } }
                @media (prefers-reduced-motion: reduce) {
                    .ps-card, .ps-fill { animation: none; transition: none; }
                    .ps-card:hover { transform: none; }
                }
                </style>
                """, unsafe_allow_html=True)

                metrics = data.get("metrics", data)
                cards = [
                    ("Top-1 Accuracy", metrics.get("top1_accuracy"), ".1%", "#70b7ff", 100),
                    ("Macro F1", metrics.get("macro_f1"), ".3f", "#b3a4ff", None),
                    ("Route Continuity", metrics.get("route_continuity", metrics.get("route_continuity_pct")), ".1f", "#55d6ae", 1),
                    ("Inference Latency", metrics.get("inference_latency_ms", metrics.get("inference_time_ms")), ".1f", "#ffc478", None),
                ]

                for column, (label, value, fmt, accent, bar_scale) in zip(st.columns(4), cards):
                    display = "&mdash;"
                    bar = ""
                    if isinstance(value, (int, float)):
                        display = format(value, fmt)
                        if label == "Route Continuity":
                            display += "%"
                        elif label == "Inference Latency":
                            display += " ms"
                        if bar_scale is not None:
                            width = min(100, max(0, value * bar_scale))
                            bar = f'<div class="ps-track"><div class="ps-fill" style="width:{width:.2f}%"></div></div>'

                    column.markdown(
                        f'<div class="ps-card" style="--accent:{accent}">'
                        f'<div class="ps-label">{label}</div>'
                        f'<div class="ps-value">{display}</div>{bar}</div>',
                        unsafe_allow_html=True,
                    )

                st.success(f"✅ HMM Viterbi decoding complete — {len(predicted_arc_ids)} continuous road arcs reconstructed.")

                st.divider()

                # Map Visualization
                st.subheader(f"Interactive Trajectory Map — Trip {selected_trip}")
                
                # Load local trip files for background map layers
                # Same partition priority as the API: evaluator_test first, student_test fallback.
                trip_dir = next(
                    (d for d in (os.path.join("Student folder", part, selected_trip)
                                 for part in ("evaluator_test", "student_test"))
                     if os.path.isdir(d)),
                    os.path.join("Student folder", "student_test", selected_trip),
                )
                
                if os.path.exists(os.path.join(trip_dir, f"{selected_trip}.track")):
                    track_df = pd.read_csv(os.path.join(trip_dir, f"{selected_trip}.track"), sep=r"\s+", header=None, names=["lon", "lat", "timestamp"])
                    nodes_df = pd.read_csv(os.path.join(trip_dir, f"{selected_trip}.nodes"), sep=r"\s+", header=None, names=["lon", "lat"])
                    arcs_df = pd.read_csv(os.path.join(trip_dir, f"{selected_trip}.arcs"), sep=r"\s+", header=None, names=["u", "v"])
                    # Ground truth is never read or drawn for the final-evaluation partition, even if a
                    # .route file happens to exist on this machine; it is used only for student_test maps.
                    route_file = os.path.join(trip_dir, f"{selected_trip}.route")
                    is_evaluator_trip = os.path.basename(os.path.dirname(trip_dir)) == "evaluator_test"
                    reference_arcs = (
                        pd.read_csv(route_file, sep=r"\s+", header=None, names=["arc_id"])["arc_id"].values.tolist()
                        if (not is_evaluator_trip and os.path.exists(route_file)) else None
                    )
                    
                    folium_map = build_trip_map(
                        track_df=track_df,
                        nodes_df=nodes_df,
                        arcs_df=arcs_df,
                        route_arcs=reference_arcs,
                        predicted_arcs=predicted_arc_ids,
                        trip_id=selected_trip
                    )

                    # Render map cleanly in Streamlit
                    map_html = folium_map.get_root().render()
                    components.html(map_html, height=550)

                    st.download_button(
                        label="⬇️ Download Interactive HTML Map",
                        data=map_html,
                        file_name=f"trip_{selected_trip}_map.html",
                        mime="text/html",
                        use_container_width=True,
                    )
                else:
                    import folium
                    import streamlit.components.v1 as components

                    gps = [[point["lat"], point["lon"]] for point in (data.get("raw_gps") or [])]
                    route = (data.get("predicted_route") or {}).get("coordinates") or []
                    points = gps + route

                    if points:
                        trip_map = folium.Map(location=points[0], zoom_start=16, prefer_canvas=True)

                        if gps:
                            gps_layer = folium.FeatureGroup(name="GPS observations (blue)").add_to(trip_map)
                            for position in gps:
                                folium.CircleMarker(
                                    location=position, radius=2, color="#1976d2",
                                    fill=True, fill_opacity=0.85,
                                ).add_to(gps_layer)

                        if route:
                            route_layer = folium.FeatureGroup(name="Predicted route (red)").add_to(trip_map)
                            if len(route) > 1:
                                folium.PolyLine(route, color="#d62728", weight=5, opacity=0.8).add_to(route_layer)
                            else:
                                folium.CircleMarker(route[0], radius=4, color="#d62728").add_to(route_layer)

                        trip_map.fit_bounds(trip_map.get_bounds(), padding=(16, 16), max_zoom=17)
                        folium.LayerControl(collapsed=False).add_to(trip_map)
                        components.html(trip_map.get_root().render(), height=540)
                    else:
                        st.warning("The API returned no GPS points or predicted route coordinates for this trip.")
            else:
                st.error(f"Error from API server: {pred_resp.text}")
        except Exception as e:
            st.error(f"Failed to communicate with API server at {api_base_url}: {e}")
else:
    st.info("Select any of the 10 evaluation trips above and click 'Snap Route & Evaluate' to begin.")
