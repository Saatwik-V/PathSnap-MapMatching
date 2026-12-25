"""
PathSnap Backend Service (api/main.py)
Author: Vikas Aihole (FastAPI Backend & Deployment Lead)

Mission:
Hosts the model inference, candidate generation, HMM/Viterbi sequential decoding,
and server-side ground-truth evaluation pipeline on Laptop 1.

Endpoints:
- GET  /health          : Health-check endpoint for Laptop 2 connection verification
- GET  /trips           : List of available reserved test trip IDs
- POST /predict/{trip_id}: Reconstructs vehicle trajectory & computes evaluation metrics
- GET  /predict/{trip_id}: Read-only test interface for convenience

Error contract (added in the hardening pass):
- 422 trip_id is not exactly 8 digits (validated before any file access)
- 404 well-formed trip_id that does not exist in any partition
- 422 the trip exists but cannot be processed (e.g. no GPS points)
- 503 no dataset on this machine, or no model file
- 500 anything unexpected; the client gets a generic message, the details go to the server log only

Run with:
uvicorn api.main:app --host 0.0.0.0 --port 8000 --reload
"""

import logging
import os
import sys
import time
from datetime import datetime

from fastapi import FastAPI, HTTPException, Path, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

# Ensure repository root is on sys.path (so `uvicorn api.main:app` works from any working directory)
REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if REPO_ROOT not in sys.path:
    sys.path.insert(0, REPO_ROOT)

import pathsnap_config as cfg
from api.utils import (
    PipelineError,
    compute_ground_truth_metrics,
    compute_route_continuity,
    compute_route_continuity_undirected,
    find_dataset_root,
    find_trip_folder,
    get_route_coordinates,
    list_available_trips,
    load_trip_data,
    reconstruct_route_pipeline,
)
from model_io import ModelIntegrityError

# Configure Terminal Logging (Evaluators explicitly look at CMD server logs!)
logging.basicConfig(
    level=logging.INFO,
    format="%(message)s",
    handlers=[logging.StreamHandler(sys.stdout)]
)
logger = logging.getLogger("pathsnap_server")

app = FastAPI(
    title="PathSnap: Distributed Map-Matching & Sequential Route Reconstruction API",
    description="Laptop 1 Backend Server hosting ML inference, HMM Viterbi decoding, and server-side ground-truth evaluation.",
    version="1.1.0",
)

# CORS: the Streamlit UI calls this API from its own server process (not from browser JavaScript), so CORS is only
# needed for browser clients such as /docs on another host. Credentials are NOT allowed (the API has no cookies or
# sessions); origins default to "*" for the LAN demo and can be restricted with PATHSNAP_CORS_ORIGINS="http://a,http://b".
_origins = [o.strip() for o in os.environ.get("PATHSNAP_CORS_ORIGINS", "*").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)

@app.exception_handler(RequestValidationError)
async def _validation_error_handler(request: Request, exc: RequestValidationError):
    """422 without echoing the offending input (FastAPI's default reply repeats it back verbatim)."""
    errors = [{"where": ".".join(str(p) for p in e.get("loc", ())), "problem": str(e.get("msg", ""))[:120]} for e in exc.errors()]
    return JSONResponse(status_code=422, content={"detail": "Invalid request parameters.", "errors": errors})


TRIP_ID_PARAM = Path(
    ...,
    pattern=cfg.TRIP_ID_PATTERN.pattern,
    min_length=8,
    max_length=8,
    description="8-digit trip id, e.g. 00000007",
)


def _resolve_model_path() -> str | None:
    """Prefers the Optuna-tuned model, falls back to the benchmark champion; None if neither exists."""
    for path in (cfg.TUNED_MODEL_PATH, cfg.BASELINE_MODEL_PATH):
        if os.path.exists(path):
            return path
    return None


@app.middleware("http")
async def log_requests(request: Request, call_next):
    """
    Middleware that logs all incoming requests and measures execution latency.
    """
    start_time = time.perf_counter()
    client_host = request.client.host if request.client else "unknown"
    method = request.method
    url_path = request.url.path

    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    # Pass request down to endpoint
    try:
        response = await call_next(request)
        duration_ms = (time.perf_counter() - start_time) * 1000.0

        if url_path in ["/health", "/trips", "/"]:
            print(f"[{timestamp}] [API {method}] {url_path} | Client: {client_host} | Status: {response.status_code} | Latency: {duration_ms:.2f}ms")

        return response
    except Exception as exc:
        duration_ms = (time.perf_counter() - start_time) * 1000.0
        print(f"[{timestamp}] [API ERROR] {method} {url_path} | Client: {client_host} | Error: {str(exc)} | Latency: {duration_ms:.2f}ms")
        raise exc


@app.get("/")
def root_info():
    """
    Root summary endpoint.
    """
    return {
        "system": "PathSnap Distributed Map-Matching",
        "node": "Laptop 1 (Model Inference & Ground-Truth Evaluation)",
        "lead": "Vikas Aihole",
        "status": "operational",
        "documentation": "/docs",
        "health": "/health",
        "trips": "/trips"
    }


@app.get("/health")
def health_check(request: Request):
    """
    Health check endpoint used by Laptop 2 to verify network connectivity.
    """
    timestamp = datetime.now().isoformat()
    client_ip = request.client.host if request.client else "127.0.0.1"
    model_path = _resolve_model_path()
    n_trips = len(list_available_trips())

    return {
        # "degraded" = the server is up but cannot serve predictions (no model file or no dataset).
        "status": "healthy" if (model_path and n_trips) else "degraded",
        "service": "PathSnap FastAPI Backend",
        "machine": os.environ.get("PATHSNAP_NODE_NAME", "Laptop 1"),
        "client_connected": client_ip,
        "timestamp": timestamp,
        "model": {"available": model_path is not None, "file": os.path.basename(model_path) if model_path else None},
        "dataset": {"trips_found": n_trips},
    }


@app.get("/trips")
def get_evaluation_trips():
    """
    Returns the list of 10 reserved evaluation trips available on the server.
    """
    data_root = find_dataset_root()
    trips = list_available_trips(data_root)
    if not trips:
        raise HTTPException(
            status_code=503,
            detail="No trip data found. Place 'Student folder/' at the repo root or set PATHSNAP_DATA_DIR "
            "(for a synthetic demo run `make toy-data` and start the API with PATHSNAP_DATA_DIR=data/toy).",
        )

    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    print(f"[{timestamp}] [TRIP DISCOVERY] Found {len(trips)} test trips: {trips}")

    return {
        "trips": trips,
        "count": len(trips),
    }


@app.get("/report")
@app.get("/report.pdf")
def download_technical_report():
    """
    Serves the official PathSnap Technical Report PDF for Laptop 2 or Evaluators.
    """
    pdf_path = os.path.join(cfg.REPO_ROOT, "report", "PathSnap_Technical_Report.pdf")
    if not os.path.exists(pdf_path):
        raise HTTPException(status_code=404, detail="Technical report PDF not found on server.")
    return FileResponse(
        pdf_path,
        media_type="application/pdf",
        filename="PathSnap_Technical_Report.pdf"
    )


@app.post("/predict/{trip_id}")
@app.get("/predict/{trip_id}")
def predict_and_evaluate(request: Request, trip_id: str = TRIP_ID_PARAM):
    """
    Core Pipeline Endpoint:
    1. Loads raw .track, .nodes, .arcs
    2. Runs geometric feature extraction & candidate generation
    3. Runs ML scoring + HMM/Viterbi DP trajectory reconstruction
    4. Evaluates predictions against private server-side .route ground truth
    5. Returns clean JSON payload to Laptop 2 (Streamlit UI)

    ``metrics.route_continuity`` is the strict directed definition used in the README; the older, looser
    "shares any node" number is returned separately as ``route_continuity_undirected``.
    """
    start_time = time.perf_counter()
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    client_ip = request.client.host if request.client else "127.0.0.1"

    print("\n" + "=" * 80)
    print(f"[{timestamp}] [EVALUATION REQUEST] POST /predict/{trip_id}")
    print(f"[{timestamp}] Client IP: {client_ip} | Trip ID: {trip_id}")

    try:
        # Ground truth for the final-evaluation partition stays server-side: metrics only, no reference geometry.
        try:
            trip_folder = find_trip_folder(trip_id)
        except FileNotFoundError:
            raise HTTPException(status_code=404, detail=f"Trip {trip_id} not found on this server.") from None
        is_evaluator_trip = os.path.basename(os.path.dirname(trip_folder)) == "evaluator_test"

        # 1. Load Trip Data
        data = load_trip_data(trip_id)
        track_df = data["track"]
        nodes_df = data["nodes"]
        arcs_df = data["arcs"]
        gt_route_arcs = data["route"]

        num_gps = len(track_df)
        num_nodes = len(nodes_df)
        num_arcs = len(arcs_df)
        num_gt = len(gt_route_arcs)
        if num_gps == 0 or num_arcs == 0:
            raise HTTPException(status_code=422, detail=f"Trip {trip_id} has no GPS points or no road network.")

        print(f"[{timestamp}] Data Ingestion: Loaded {num_gps:,} GPS points | {num_nodes:,} nodes | {num_arcs:,} arcs | {num_gt} ground-truth arcs")

        # 2. Champion model artifact (Optuna-tuned preferred); missing model is a server problem, not a client error
        model_path = _resolve_model_path()
        if model_path is None:
            raise HTTPException(status_code=503, detail="No trained model file found on the server (results/best_tuned_model.joblib).")

        # 3. Trajectory Reconstruction (Model + HMM Viterbi)
        print(f"[{timestamp}] Sequential Decoding: Running HMM Viterbi road network snapping...")
        decode_start = time.perf_counter()
        point_pred_arcs, seq_pred_arcs = reconstruct_route_pipeline(
            trip_id=trip_id,
            track_df=track_df,
            nodes_df=nodes_df,
            arcs_df=arcs_df,
            model_path=model_path,
        )
        decode_time_ms = (time.perf_counter() - decode_start) * 1000.0

        # 4. Server-Side Ground-Truth Evaluation
        continuity_pct = compute_route_continuity(seq_pred_arcs, arcs_df)
        continuity_undirected_pct = compute_route_continuity_undirected(seq_pred_arcs, arcs_df)
        gt_metrics = compute_ground_truth_metrics(point_pred_arcs, gt_route_arcs, track_df, nodes_df, arcs_df)

        total_latency_ms = (time.perf_counter() - start_time) * 1000.0

        top1_acc = gt_metrics["top1_accuracy"]
        macro_f1 = gt_metrics["macro_f1"]

        # Evaluator-facing CMD logs (Crucial requirement!)
        print(f"[{timestamp}] Server-Side Ground-Truth Evaluation Results:")
        print(f"    ├── Observation Top-1 Accuracy : {top1_acc * 100:.2f}%")
        print(f"    ├── Route Continuity %         : {continuity_pct:.2f}%")
        print(f"    ├── Macro F1-Score             : {macro_f1:.4f}")
        print(f"    ├── Sequential Decode Time     : {decode_time_ms:.2f} ms")
        print(f"    └── Total Inference Latency    : {total_latency_ms:.2f} ms")
        print(f"[{timestamp}] Response Status: 200 OK | Predicted {len(seq_pred_arcs)} continuous arcs")
        print("=" * 80 + "\n")

        # 5. Extract Map Coordinates for Uttam's Folium Layers
        predicted_coords = get_route_coordinates(seq_pred_arcs, arcs_df, nodes_df)
        reference_coords = get_route_coordinates(gt_route_arcs, arcs_df, nodes_df)

        # Raw GPS points sampled for fast map rendering (up to 500 points for responsiveness)
        step = max(1, len(track_df) // 500)
        sampled_track = track_df.iloc[::step]
        raw_gps = [
            {"lat": float(lat), "lon": float(lon), "timestamp": float(ts)}
            for lat, lon, ts in zip(sampled_track["lat"], sampled_track["lon"], sampled_track["timestamp"], strict=True)
        ]

        # Bounding box
        lat_min, lat_max = float(track_df["lat"].min()), float(track_df["lat"].max())
        lon_min, lon_max = float(track_df["lon"].min()), float(track_df["lon"].max())

        # Construct response payload
        return {
            "trip_id": trip_id,
            "status": "success",
            "timestamp": timestamp,
            "metrics": {
                "top1_accuracy": top1_acc,
                "route_continuity": continuity_pct,
                "route_continuity_undirected": continuity_undirected_pct,
                "macro_f1": macro_f1,
                "precision": gt_metrics.get("precision", 0.0),
                "recall": gt_metrics.get("recall", 0.0),
                "inference_latency_ms": round(total_latency_ms, 2),
            },
            "summary": {
                "num_gps_points": num_gps,
                "num_predicted_arcs": len(seq_pred_arcs),
                "num_reference_arcs": num_gt,
            },
            "bounding_box": {
                "min_lat": lat_min,
                "max_lat": lat_max,
                "min_lon": lon_min,
                "max_lon": lon_max,
                "center": [(lat_min + lat_max) * 0.5, (lon_min + lon_max) * 0.5],
            },
            "predicted_route": {
                "arc_ids": seq_pred_arcs,
                "coordinates": predicted_coords,
            },
            **({} if is_evaluator_trip else {"reference_route": {
                "arc_ids": gt_route_arcs,
                "coordinates": reference_coords,
            }}),
            "raw_gps": raw_gps,
        }

    except HTTPException as exc:
        print(f"[{timestamp}] [REJECTED] trip {trip_id}: HTTP {exc.status_code} {exc.detail}")
        print("=" * 80 + "\n")
        raise
    except PipelineError as exc:
        print(f"[{timestamp}] [UNPROCESSABLE] trip {trip_id}: {exc}")
        print("=" * 80 + "\n")
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except ModelIntegrityError as exc:
        logger.error("Model integrity check failed: %s", exc)
        print(f"[{timestamp}] [ERROR] model integrity check failed for trip {trip_id}")
        print("=" * 80 + "\n")
        raise HTTPException(status_code=503, detail="Model file failed its integrity check; see the server log.") from exc
    except Exception as exc:
        # Full details (which may contain server file paths) go to the server log only, never to the client.
        logger.exception("Unexpected failure while processing trip %s", trip_id)
        print(f"[{timestamp}] [ERROR] Evaluation failed for trip {trip_id}: {type(exc).__name__}")
        print("=" * 80 + "\n")
        raise HTTPException(status_code=500, detail="Internal error while processing this trip; see the server log.") from exc
