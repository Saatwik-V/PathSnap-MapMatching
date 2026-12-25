"""FastAPI endpoints through TestClient: valid, malformed, empty, too-long input, health, error contract."""

import os
import shutil

import pytest
from fastapi.testclient import TestClient

import api.main as main
import pathsnap_config as cfg
from tests.helpers import write_meter_trip


@pytest.fixture()
def client(toy_root, monkeypatch):
    """API pointed at the synthetic dataset, using the real committed model (integrity-checked)."""
    monkeypatch.setattr(cfg, "find_data_root", lambda: toy_root)
    return TestClient(main.app, raise_server_exceptions=False)


@pytest.fixture()
def no_data_client(monkeypatch):
    monkeypatch.setattr(cfg, "find_data_root", lambda: None)
    monkeypatch.setattr("api.utils.REPO_ROOT", "/nonexistent-root-for-test")
    return TestClient(main.app, raise_server_exceptions=False)


# ------------------------------------------------------------------ health, root, trips
def test_health_reports_model_and_dataset(client):
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "healthy"
    assert body["model"]["available"] is True and body["model"]["file"].endswith(".joblib")
    assert body["dataset"]["trips_found"] == 1  # evaluator_test has one trip and takes precedence
    assert "pre_lunch_checkpoint" not in body  # hackathon leftover removed


def test_health_degrades_instead_of_failing_when_there_is_no_dataset(no_data_client):
    r = no_data_client.get("/health")
    assert r.status_code == 200 and r.json()["status"] == "degraded"


def test_root_lists_entry_points(client):
    assert client.get("/").json()["health"] == "/health"


def test_trips_lists_evaluator_partition_first_and_leaks_no_server_path(client):
    r = client.get("/trips")
    assert r.status_code == 200
    assert r.json() == {"trips": ["00000007"], "count": 1}


def test_trips_503_with_hint_when_no_data(no_data_client):
    r = no_data_client.get("/trips")
    assert r.status_code == 503 and "PATHSNAP_DATA_DIR" in r.json()["detail"]


def test_report_pdf_is_served(client):
    r = client.get("/report.pdf")
    assert r.status_code == 200 and r.headers["content-type"] == "application/pdf" and r.content.startswith(b"%PDF")


# ------------------------------------------------------------------ predict: valid
@pytest.mark.slow
def test_predict_student_trip_returns_scores_route_and_reference(client):
    r = client.post("/predict/00000005")  # a student_test trip is reachable only when no evaluator trip shadows it, see below
    # The toy dataset has an evaluator_test partition, which is listed first by /trips, but find_trip_folder still finds
    # student_test trips by id: they are served WITH their reference geometry.
    assert r.status_code == 200
    body = r.json()
    m = body["metrics"]
    assert set(m) >= {"top1_accuracy", "route_continuity", "route_continuity_undirected", "macro_f1", "precision", "recall", "inference_latency_ms"}
    assert 0.8 <= m["top1_accuracy"] <= 1.0  # easy synthetic trip, committed model
    assert m["route_continuity"] <= m["route_continuity_undirected"] <= 100.0
    assert body["summary"]["num_gps_points"] > 50
    assert body["predicted_route"]["coordinates"] and body["reference_route"]["coordinates"]
    assert len(body["raw_gps"]) <= 500
    assert body["bounding_box"]["min_lat"] < body["bounding_box"]["max_lat"]


@pytest.mark.slow
def test_predict_evaluator_trip_withholds_the_reference_geometry(client):
    r = client.post("/predict/00000007")
    assert r.status_code == 200
    body = r.json()
    assert "reference_route" not in body  # ground truth never leaves the server for the final-evaluation partition
    assert body["metrics"]["top1_accuracy"] > 0  # ... but the server still scores it


@pytest.mark.slow
def test_get_and_post_predict_agree(client):
    a = client.get("/predict/00000005").json()
    b = client.post("/predict/00000005").json()
    for k in ("top1_accuracy", "route_continuity", "macro_f1"):
        assert a["metrics"][k] == b["metrics"][k]
    assert a["predicted_route"]["arc_ids"] == b["predicted_route"]["arc_ids"]


# ------------------------------------------------------------------ predict: bad input
@pytest.mark.parametrize(
    "trip_id",
    ["abc", "1234567", "123456789", "abcdefgh", "0000000a", "%20%20%20%20%20%20%20%20", "٠٠٠٠٠٠٠٧", "9" * 300, "0" * 5000],
)
def test_malformed_or_too_long_ids_are_rejected_with_422_and_not_echoed(client, trip_id):
    r = client.post(f"/predict/{trip_id}")
    assert r.status_code == 422
    assert r.json()["detail"] == "Invalid request parameters."
    assert trip_id not in r.text  # the offending value is not reflected back
    assert len(r.text) < 400


@pytest.mark.parametrize("path", ["/predict/", "/predict", "/predict/../../etc/passwd", "/predict/%2e%2e%2f%2e%2e%2fetc", "/predict/..%5c..%5c"])
def test_empty_and_traversal_style_paths_never_succeed(client, path):
    r = client.post(path)
    assert r.status_code in (404, 405, 422)


def test_well_formed_but_unknown_trip_is_404_without_server_paths(client, toy_root):
    r = client.post("/predict/99999999")
    assert r.status_code == 404
    assert toy_root not in r.text and "/" not in r.json()["detail"].replace("Trip 99999999 not found on this server.", "")


def test_trip_with_empty_track_file_is_422(toy_root, monkeypatch, tmp_path):
    write_meter_trip(str(tmp_path / "student_test"), "00000042", [(0, 0), (100, 0)], [(0, 1)], [(10, 1, 1), (20, 1, 2)], route=[0])
    open(tmp_path / "student_test" / "00000042" / "00000042.track", "w").close()  # truncate to 0 bytes
    monkeypatch.setattr(cfg, "find_data_root", lambda: str(tmp_path))
    r = TestClient(main.app, raise_server_exceptions=False).post("/predict/00000042")
    assert r.status_code == 422 and "no GPS points" in r.json()["detail"]


# ------------------------------------------------------------------ predict: server-side problems
def test_missing_model_is_503(client, monkeypatch):
    monkeypatch.setattr(main, "_resolve_model_path", lambda: None)
    r = client.post("/predict/00000005")
    assert r.status_code == 503 and "model" in r.json()["detail"].lower()
    assert client.get("/health").json()["status"] == "degraded"


def test_tampered_model_file_is_refused_with_503(client, monkeypatch, tmp_path):
    import model_io

    model_io.clear_cache()
    evil = tmp_path / os.path.basename(cfg.TUNED_MODEL_PATH)  # same name as the manifest entry, different bytes
    shutil.copy(cfg.TUNED_MODEL_PATH, evil)
    with open(evil, "ab") as f:
        f.write(b"tampered")
    monkeypatch.setattr(main, "_resolve_model_path", lambda: str(evil))
    r = client.post("/predict/00000005")
    assert r.status_code == 503 and "integrity" in r.json()["detail"].lower()
    model_io.clear_cache()


def test_unexpected_failure_returns_generic_500_without_leaking_details(client, monkeypatch):
    def boom(**kwargs):
        raise RuntimeError("secret detail /srv/someone/private/file.csv")

    monkeypatch.setattr(main, "reconstruct_route_pipeline", boom)
    r = client.post("/predict/00000005")
    assert r.status_code == 500
    assert "secret" not in r.text and "/srv/" not in r.text
    assert "server log" in r.json()["detail"]


# ------------------------------------------------------------------ CORS
def test_cors_does_not_allow_credentials(client):
    r = client.options("/health", headers={"Origin": "http://evil.example", "Access-Control-Request-Method": "GET"})
    assert r.headers.get("access-control-allow-credentials") is None


def test_cors_origins_can_be_restricted_by_env(monkeypatch):
    import importlib

    monkeypatch.setenv("PATHSNAP_CORS_ORIGINS", "http://good.example")
    try:
        reloaded = importlib.reload(main)
        c = TestClient(reloaded.app)
        ok = c.options("/health", headers={"Origin": "http://good.example", "Access-Control-Request-Method": "GET"})
        bad = c.options("/health", headers={"Origin": "http://evil.example", "Access-Control-Request-Method": "GET"})
        assert ok.headers.get("access-control-allow-origin") == "http://good.example"
        assert bad.status_code == 400  # Starlette rejects a preflight from a disallowed origin
    finally:
        monkeypatch.delenv("PATHSNAP_CORS_ORIGINS")
        importlib.reload(main)
