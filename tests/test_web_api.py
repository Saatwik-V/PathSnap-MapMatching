"""Tests for the replay API (web/api/index.py). No network, no dataset, no model: it only reads web/api/data/."""

from __future__ import annotations

import importlib
import json
import shutil
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from web.api import index as web_index  # noqa: E402  (needs ROOT on sys.path)

DATA = ROOT / "web" / "api" / "data"
INDEX = json.loads((DATA / "index.json").read_text(encoding="utf-8"))
TRIPS = INDEX["trips"]
CACHE = "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400"

client = TestClient(web_index.app)


def _first(partition: str) -> dict:
    return next(t for t in TRIPS if t["partition"] == partition)


# ---- health ---------------------------------------------------------------------------------------------------------


def test_health():
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.headers["content-type"] == "application/json"
    body = r.json()
    assert body["status"] == "ok" and body["mode"] == "replay"
    assert body["trips"] == len(TRIPS) == 11
    assert isinstance(body["data_version"], str) and len(body["data_version"]) >= 8
    assert set(body) == {"status", "mode", "trips", "data_version"}
    assert r.headers["cache-control"] == "no-store"


def test_health_head_works_for_platform_checks():
    assert client.head("/api/health").status_code == 200


# ---- trips list -----------------------------------------------------------------------------------------------------


def test_list_matches_index_file_and_adds_mode():
    r = client.get("/api/trips")
    assert r.status_code == 200
    assert r.headers["content-type"] == "application/json"
    body = r.json()
    assert body["mode"] == "replay"
    assert body["trips"] == INDEX["trips"]
    assert body["n_trips"] == len(body["trips"])
    assert {k: v for k, v in body.items() if k != "mode"} == INDEX


def test_list_matches_files_on_disk():
    listed = {t["id"]: t for t in client.get("/api/trips").json()["trips"]}
    on_disk = {p.stem: p for p in (DATA / "trips").glob("*.json")}
    assert set(listed) == set(on_disk)
    for tid, entry in listed.items():
        assert on_disk[tid].stat().st_size == entry["bytes"]
        assert entry["file"] == f"trips/{tid}.json"
        for key in ("id", "partition", "n_points"):
            assert key in entry


def test_cache_headers_on_data_endpoints():
    for url in ("/api/trips", "/api/summary", "/api/models", f"/api/trips/{TRIPS[0]['id']}"):
        r = client.get(url)
        assert r.headers["cache-control"] == CACHE, url
        assert r.headers["x-content-type-options"] == "nosniff"
        assert r.headers["etag"].startswith('"')


# ---- single trips ---------------------------------------------------------------------------------------------------


@pytest.mark.parametrize("partition", ["student_test", "training"])
def test_trip_for_each_partition_is_served_as_stored(partition):
    entry = _first(partition)
    r = client.get(f"/api/trips/{entry['id']}")
    assert r.status_code == 200
    assert r.headers["content-type"] == "application/json"
    assert r.content == (DATA / entry["file"]).read_bytes()  # byte for byte
    trip = r.json()
    assert trip["id"] == entry["id"] and trip["partition"] == partition
    assert trip["has_prediction"] is (partition == "student_test")
    assert trip["counts_towards_accuracy_claims"] is (partition == "student_test")


def test_every_listed_trip_is_servable():
    for entry in TRIPS:
        r = client.get(f"/api/trips/{entry['id']}")
        assert r.status_code == 200 and len(r.content) == entry["bytes"]


def test_unknown_but_well_formed_id_is_404_with_detail():
    r = client.get("/api/trips/00000001")
    assert r.status_code == 404
    assert set(r.json()) == {"detail"} and "00000001" in r.json()["detail"]


def test_evaluator_trip_is_404_and_points_to_summary():
    summary = json.loads((DATA / "summary.json").read_text(encoding="utf-8"))
    evaluator = next(t["id"] for t in summary["trips"] if t["partition"] == "evaluator")
    r = client.get(f"/api/trips/{evaluator}")
    assert r.status_code == 404
    assert "metrics only" in r.json()["detail"]


@pytest.mark.parametrize(
    "bad",
    [
        "abc",
        "1234567",  # 7 digits
        "123456789",  # 9 digits
        "0000000a",
        "%2e%2e",
        "..%2f..%2fetc%2fpasswd",
        "..%2F..%2Fpyproject.toml",
        "%2e%2e%2f%2e%2e%2findex",
        "..%5c..%5cwindows",
        "00000007%2f..%2f00000052",
        "00000007%00",
        "00000007%20",
        "%EF%BC%90%EF%BC%90%EF%BC%90%EF%BC%90%EF%BC%90%EF%BC%90%EF%BC%90%EF%BC%97",  # full-width digits
        "0000000%D9%A7",  # Arabic-Indic digit
        "00000007.json",
    ],
)
def test_malformed_or_traversal_id_is_422_and_does_not_echo_input(bad):
    r = client.get(f"/api/trips/{bad}")
    assert r.status_code == 422, r.text
    body = r.json()
    assert body["detail"] == "Invalid request parameters."
    assert "passwd" not in r.text and "windows" not in r.text and "pyproject" not in r.text


def test_trailing_newline_is_never_a_valid_id():
    # Whether Starlette's matcher rejects it (404, seen on Python 3.12) or hands it to the validator (422, Python 3.13)
    # depends on the interpreter's regex; what matters is that it never returns the trip.
    r = client.get("/api/trips/00000007%0A")
    assert r.status_code in (404, 422)
    assert "schema_version" not in r.text


def test_literal_dotdot_in_path_never_reaches_the_filesystem():
    # httpx may normalise the literal form; either way no file content can come back.
    r = client.get("/api/trips/../../README.md")
    assert r.status_code in (404, 422)
    assert "PathSnap" not in r.text


def test_unknown_api_path_is_json_404():
    r = client.get("/api/nope")
    assert r.status_code == 404 and r.json() == {"detail": "Not Found"}


# ---- summary --------------------------------------------------------------------------------------------------------


def test_summary_is_summary_json():
    r = client.get("/api/summary")
    assert r.status_code == 200
    assert r.content == (DATA / "summary.json").read_bytes()
    body = r.json()
    assert body["student_test"]["mean_of_trips_pct"]["hmm_accuracy"] == pytest.approx(88.8586)
    assert all(v["ok"] for v in body["verification"])


# ---- models ---------------------------------------------------------------------------------------------------------


def test_models_is_models_json():
    r = client.get("/api/models")
    assert r.status_code == 200
    assert r.headers["content-type"] == "application/json"
    assert r.content == (DATA / "models.json").read_bytes()
    body = r.json()
    assert [m["name"] for m in body["models"]][3] == "Histogram Gradient Boosting"
    assert len(body["models"]) == 5
    assert body["derived"]["histgb_gap_to_best_cv_macro_f1"] == pytest.approx(0.0044)
    assert client.head("/api/models").status_code == 200


def test_models_post_is_405():
    assert client.post("/api/models").status_code == 405


def test_store_rejects_missing_or_malformed_models(data_copy):
    (data_copy / "models.json").write_text(json.dumps({"schema_version": 1, "models": []}), encoding="utf-8")
    with pytest.raises(web_index.DataError, match="models"):
        web_index.ReplayStore(data_copy)
    (data_copy / "models.json").unlink()
    with pytest.raises(web_index.DataError, match="models.json"):
        web_index.ReplayStore(data_copy)


# ---- story data (optional, additive) -------------------------------------------------------------------------------


STORY_IDS = [t["id"] for t in TRIPS if "story" in t]


def test_story_exists_for_the_ten_student_test_trips_only():
    assert STORY_IDS == [t["id"] for t in TRIPS if t["partition"] == "student_test"] and len(STORY_IDS) == 10


@pytest.mark.parametrize("tid", STORY_IDS)
def test_story_is_served_as_stored(tid):
    entry = next(t for t in TRIPS if t["id"] == tid)
    r = client.get(f"/api/trips/{tid}/story")
    assert r.status_code == 200
    assert r.headers["content-type"] == "application/json"
    assert r.headers["cache-control"] == CACHE and r.headers["etag"]
    assert r.content == (DATA / entry["story"]["file"]).read_bytes()
    assert len(r.content) == entry["story"]["bytes"] < 400_000
    assert r.json()["id"] == tid and r.json()["level"] == entry["story"]["level"]


def test_story_head_works_and_matches_get():
    h = client.head("/api/trips/00000052/story")
    assert h.status_code == 200 and h.headers["etag"] == client.get("/api/trips/00000052/story").headers["etag"]


def test_old_trip_endpoint_is_unchanged_by_the_story_route():
    r = client.get("/api/trips/00000052")
    assert r.status_code == 200 and r.content == (DATA / "trips" / "00000052.json").read_bytes()


def test_story_404_for_training_unknown_and_evaluator_trips():
    training = _first("training")["id"]
    r = client.get(f"/api/trips/{training}/story")
    assert r.status_code == 404 and "no story data" in r.json()["detail"]
    assert client.get("/api/trips/00000001/story").status_code == 404
    summary = json.loads((DATA / "summary.json").read_text(encoding="utf-8"))
    evaluator = next(t["id"] for t in summary["trips"] if t["partition"] == "evaluator")
    r = client.get(f"/api/trips/{evaluator}/story")
    assert r.status_code == 404 and "metrics only" in r.json()["detail"]


@pytest.mark.parametrize("bad", ["abc", "1234567", "123456789", "0000000a", "..", "%2e%2e", "00000007%00", "00000007%0A", "00000007.json"])
def test_story_malformed_id_is_422_without_echo(bad):
    r = client.get(f"/api/trips/{bad}/story")
    assert r.status_code in (404, 422), r.text  # the newline form is rejected by the matcher on some interpreters
    if r.status_code == 422:
        assert r.json()["detail"] == "Invalid request parameters." and bad not in r.text
    assert "schema_version" not in r.text


def test_story_is_not_served_with_other_suffixes():
    assert client.get("/api/trips/00000052/story/").status_code in (404, 422)
    assert client.get("/api/trips/00000052/stories").status_code in (404, 422)
    assert client.post("/api/trips/00000052/story").status_code == 405


def test_story_bytes_are_part_of_the_data_version():
    assert web_index.store.data_version == client.get("/api/health").json()["data_version"]


# ---- ETag / 304 ----------------------------------------------------------------------------------------------------


@pytest.mark.parametrize("url", ["/api/trips", "/api/summary", "/api/models", "/api/trips/00000052", "/api/trips/00000052/story"])
def test_etag_and_conditional_get(url):
    first = client.get(url)
    etag = first.headers["etag"]
    assert client.get(url).headers["etag"] == etag  # stable

    second = client.get(url, headers={"If-None-Match": etag})
    assert second.status_code == 304
    assert second.content == b""
    assert second.headers["etag"] == etag and second.headers["cache-control"] == CACHE

    assert client.get(url, headers={"If-None-Match": f"W/{etag}"}).status_code == 304
    assert client.get(url, headers={"If-None-Match": f'"other", {etag}'}).status_code == 304
    assert client.get(url, headers={"If-None-Match": "*"}).status_code == 304
    assert client.get(url, headers={"If-None-Match": '"stale"'}).status_code == 200


def test_etags_differ_between_documents():
    etags = {client.get(u).headers["etag"] for u in ("/api/trips", "/api/summary", "/api/models", "/api/trips/00000052", "/api/trips/00000007")}
    assert len(etags) == 5


# ---- predict is not offered ----------------------------------------------------------------------------------------


@pytest.mark.parametrize("method,url", [("post", "/api/predict"), ("post", "/api/predict/00000007"), ("get", "/api/predict/00000007")])
def test_predict_is_501_replay_only(method, url):
    r = getattr(client, method)(url, json={"anything": 1}) if method == "post" else client.get(url)
    assert r.status_code == 501
    detail = r.json()["detail"]
    assert "replay-only" in detail and "not published" in detail


def test_predict_is_not_in_openapi_schema():
    schema = client.get("/api/openapi.json").json()
    assert sorted(schema["paths"]) == ["/api/health", "/api/models", "/api/summary", "/api/trips", "/api/trips/{trip_id}", "/api/trips/{trip_id}/story"]


def test_no_write_endpoints():
    for path, spec in client.get("/api/openapi.json").json()["paths"].items():
        assert set(spec) == {"get"}, path
    for method in ("put", "delete", "patch"):
        assert getattr(client, method)("/api/trips/00000052").status_code == 405


def test_swagger_ui_is_disabled():
    assert client.get("/docs").status_code == 404
    assert client.get("/api/docs").status_code == 404


# ---- sizes ----------------------------------------------------------------------------------------------------------


def test_response_sizes_are_small():
    assert len(client.get("/api/trips").content) < 20_000
    assert len(client.get("/api/summary").content) < 40_000
    biggest = max(len(client.get(f"/api/trips/{t['id']}").content) for t in TRIPS)
    assert biggest < 300_000  # well under Vercel's 4.5 MB function response limit
    assert sum(t["bytes"] for t in TRIPS) < 2_000_000


# ---- CORS and compression are opt-in ------------------------------------------------------------------------------


def test_no_cors_headers_by_default():
    r = client.get("/api/trips", headers={"Origin": "https://example.org"})
    assert "access-control-allow-origin" not in r.headers


def _reload_app(monkeypatch, **env):
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    return importlib.reload(web_index)


@pytest.fixture
def restore_module():
    yield
    importlib.reload(web_index)


def test_cors_origins_env_var(monkeypatch, restore_module):
    mod = _reload_app(monkeypatch, PATHSNAP_CORS_ORIGINS="https://a.example, https://b.example")
    c = TestClient(mod.app)
    ok = c.get("/api/trips", headers={"Origin": "https://a.example"})
    assert ok.headers["access-control-allow-origin"] == "https://a.example"
    assert "access-control-allow-credentials" not in ok.headers
    other = c.get("/api/trips", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in other.headers


def test_gzip_env_var(monkeypatch, restore_module):
    mod = _reload_app(monkeypatch, PATHSNAP_GZIP="1")
    r = TestClient(mod.app).get("/api/trips/00000007", headers={"Accept-Encoding": "gzip"})
    assert r.headers["content-encoding"] == "gzip"
    assert r.json()["id"] == "00000007"  # httpx decodes transparently
    assert client.get("/api/trips/00000007", headers={"Accept-Encoding": "gzip"}).headers.get("content-encoding") is None


# ---- startup validation ---------------------------------------------------------------------------------------------


@pytest.fixture
def data_copy(tmp_path):
    dest = tmp_path / "data"
    shutil.copytree(DATA, dest)
    return dest


def test_store_loads_the_real_data():
    store = web_index.ReplayStore(DATA)
    assert len(store.trips) == len(TRIPS)
    assert len(store.data_version) == 12


def test_store_rejects_missing_trip_file(data_copy):
    (data_copy / "trips" / "00000052.json").unlink()
    with pytest.raises(web_index.DataError, match="00000052"):
        web_index.ReplayStore(data_copy)


def test_store_rejects_extra_trip_file(data_copy):
    shutil.copy(data_copy / "trips" / "00000052.json", data_copy / "trips" / "00000099.json")
    with pytest.raises(web_index.DataError, match="disagree"):
        web_index.ReplayStore(data_copy)


def test_store_rejects_modified_trip_file(data_copy):
    path = data_copy / "trips" / "00000052.json"
    path.write_text(path.read_text(encoding="utf-8") + " ", encoding="utf-8")
    with pytest.raises(web_index.DataError, match="bytes"):
        web_index.ReplayStore(data_copy)


def test_store_rejects_missing_story_file(data_copy):
    (data_copy / "story" / "00000052.json").unlink()
    with pytest.raises(web_index.DataError, match="00000052"):
        web_index.ReplayStore(data_copy)


def test_store_rejects_stray_story_file(data_copy):
    shutil.copy(data_copy / "story" / "00000052.json", data_copy / "story" / "00000099.json")
    with pytest.raises(web_index.DataError, match="story/"):
        web_index.ReplayStore(data_copy)


def test_store_rejects_modified_story_file(data_copy):
    path = data_copy / "story" / "00000052.json"
    path.write_text(path.read_text(encoding="utf-8") + " ", encoding="utf-8")
    with pytest.raises(web_index.DataError, match="story 00000052"):
        web_index.ReplayStore(data_copy)


def test_store_without_any_story_data_still_loads(data_copy):
    """The story fields are optional: a data folder in the old layout keeps working."""
    index = json.loads((data_copy / "index.json").read_text(encoding="utf-8"))
    for t in index["trips"]:
        t.pop("story", None)
    (data_copy / "index.json").write_text(json.dumps(index), encoding="utf-8")
    for p in (data_copy / "story").glob("*.json"):
        p.unlink()
    store = web_index.ReplayStore(data_copy)
    assert store.stories == {} and len(store.trips) == len(TRIPS)


def test_store_rejects_unparseable_json(data_copy):
    (data_copy / "summary.json").write_text("{not json", encoding="utf-8")
    with pytest.raises(web_index.DataError, match="summary.json"):
        web_index.ReplayStore(data_copy)


def test_store_rejects_wrong_count_and_bad_id(data_copy):
    index = json.loads((data_copy / "index.json").read_text(encoding="utf-8"))
    index["n_trips"] = 99
    (data_copy / "index.json").write_text(json.dumps(index), encoding="utf-8")
    with pytest.raises(web_index.DataError, match="n_trips"):
        web_index.ReplayStore(data_copy)
    index["n_trips"] = len(index["trips"])
    index["trips"][0]["id"] = "../x"
    (data_copy / "index.json").write_text(json.dumps(index), encoding="utf-8")
    with pytest.raises(web_index.DataError, match="bad trip id"):
        web_index.ReplayStore(data_copy)


def test_store_rejects_index_trip_mismatch(data_copy):
    index = json.loads((data_copy / "index.json").read_text(encoding="utf-8"))
    index["trips"][0]["partition"] = "training"
    (data_copy / "index.json").write_text(json.dumps(index), encoding="utf-8")
    with pytest.raises(web_index.DataError, match="partition"):
        web_index.ReplayStore(data_copy)


def test_store_rejects_missing_directory(tmp_path):
    with pytest.raises(web_index.DataError, match="index.json"):
        web_index.ReplayStore(tmp_path)
