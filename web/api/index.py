"""PathSnap replay API (web/api/index.py).

A small read-only FastAPI app that serves the precomputed replay data in ``web/api/data/``.
It does not run the model: the course dataset is not published, so there is nothing to run it on.
See ``docs/08-live-demo-architecture.md`` and ``web/SCHEMA.md``.

Endpoints (the contract the frontend depends on):

    GET  /api/health         {"status","mode":"replay","trips","data_version"}
    GET  /api/trips          index.json (trips list) plus "mode": "replay"
    GET  /api/trips/{id}     one trip file, byte for byte; id must match ^[0-9]{8}$
    GET  /api/trips/{id}/story  optional story data (stages, per-fix scoreboard, decision inspector); 404 for trips without it
    GET  /api/summary        summary.json
    GET  /api/models         models.json (five-model comparison, tuning, HMM settings grid)
    POST /api/predict        501: live inference is not offered (hidden from the OpenAPI schema)

Error shape matches the original local API (``api/main.py``): ``{"detail": "..."}``; a malformed request is
422 ``{"detail": "Invalid request parameters.", "errors": [...]}`` and never echoes the offending input.

Run locally from the repository root:

    uvicorn web.api.index:app --reload --port 8000

Environment (all optional):

    PATHSNAP_CORS_ORIGINS  comma-separated origins allowed cross-origin (default: none, same-origin only)
    PATHSNAP_GZIP          "1" to gzip responses in the app (Vercel compresses by itself; useful on Render)
    PATHSNAP_DATA_DIR      override the data directory (default: ``data/`` next to this file)
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi import Path as PathParam
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse, Response

logger = logging.getLogger("pathsnap_web")

TRIP_ID_RE = re.compile(r"^[0-9]{8}$")
SCHEMA_VERSION = 1
MODE = "replay"

# Browsers revalidate after 5 minutes (a cheap 304); the CDN keeps a copy for an hour and may serve a stale one for a day
# while it refetches. The data only changes when a new deployment is made.
CACHE_CONTROL = "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400"

PREDICT_501 = (
    "Live inference is not offered. This deployment is replay-only: it serves results the real PathSnap pipeline "
    "already produced, because the course dataset the model needs is not published. See /api/trips for the available replays."
)

DEFAULT_DATA_DIR = Path(__file__).resolve().parent / "data"


class DataError(RuntimeError):
    """The replay data on disk is missing, malformed or inconsistent."""


def _etag(content: bytes) -> str:
    return '"' + hashlib.sha256(content).hexdigest()[:32] + '"'


class Doc:
    """One JSON response body, kept as bytes so it is served exactly as stored, with its ETag."""

    __slots__ = ("body", "etag")

    def __init__(self, body: bytes) -> None:
        self.body = body
        self.etag = _etag(body)


class ReplayStore:
    """All replay data, read and validated once, then held in memory (about 1.6 MB)."""

    def __init__(self, data_dir: Path) -> None:
        self.data_dir = Path(data_dir)
        index = self._read_json(self.data_dir / "index.json")
        summary = self._read_json(self.data_dir / "summary.json")
        self.index_entries = self._check_index(index)
        self.summary = Doc(self._read_bytes(self.data_dir / "summary.json"))
        self._check_summary(summary)
        models = self._read_json(self.data_dir / "models.json")
        self._check_models(models)
        self.models = Doc(self._read_bytes(self.data_dir / "models.json"))

        self.trips: dict[str, Doc] = {}
        self.stories: dict[str, Doc] = {}
        for entry in self.index_entries:
            raw = self._read_bytes(self.data_dir / entry["file"])
            self._check_trip(entry, raw)
            self.trips[entry["id"]] = Doc(raw)
            if "story" in entry:  # optional, additive: the story files are only expected for entries that announce one
                story_raw = self._read_bytes(self.data_dir / entry["story"]["file"])
                self._check_story(entry, story_raw)
                self.stories[entry["id"]] = Doc(story_raw)
        self._check_no_stray_files()

        # /api/trips is index.json with one extra top-level field; it is the only body built by re-serialising.
        listing = dict(index)
        listing["mode"] = MODE
        self.listing = Doc(json.dumps(listing, separators=(",", ":"), ensure_ascii=False).encode("utf-8"))
        self.evaluator_ids = {r["id"] for r in summary.get("trips", []) if r.get("partition") == "evaluator"}

        digest = hashlib.sha256()
        for name in sorted(self.trips):
            digest.update(name.encode() + self.trips[name].etag.encode())
        for name in sorted(self.stories):
            digest.update(b"story" + name.encode() + self.stories[name].etag.encode())
        digest.update(self.summary.etag.encode())
        digest.update(self.models.etag.encode())
        digest.update(self._read_bytes(self.data_dir / "index.json"))
        self.data_version = digest.hexdigest()[:12]

    # -- loading and validation -------------------------------------------------------------------------------------

    @staticmethod
    def _read_bytes(path: Path) -> bytes:
        try:
            return path.read_bytes()
        except OSError:
            raise DataError(f"missing or unreadable data file: {path.name}") from None

    @classmethod
    def _read_json(cls, path: Path) -> Any:
        try:
            return json.loads(cls._read_bytes(path))
        except ValueError as exc:
            raise DataError(f"cannot parse {path.name}: {exc}") from None

    def _check_index(self, index: Any) -> list[dict]:
        if not isinstance(index, dict) or index.get("schema_version") != SCHEMA_VERSION:
            raise DataError(f"index.json: expected an object with schema_version {SCHEMA_VERSION}")
        trips = index.get("trips")
        if not isinstance(trips, list) or not trips:
            raise DataError("index.json: 'trips' must be a non-empty list")
        if index.get("n_trips") != len(trips):
            raise DataError(f"index.json: n_trips={index.get('n_trips')} but {len(trips)} trips listed")
        seen = set()
        for e in trips:
            tid = e.get("id") if isinstance(e, dict) else None
            if not isinstance(tid, str) or not TRIP_ID_RE.fullmatch(tid):
                raise DataError(f"index.json: bad trip id {tid!r}")
            if tid in seen:
                raise DataError(f"index.json: duplicate trip id {tid}")
            seen.add(tid)
            if e.get("file") != f"trips/{tid}.json":
                raise DataError(f"index.json: trip {tid} has unexpected file {e.get('file')!r}")
            story = e.get("story")
            if story is not None and (not isinstance(story, dict) or story.get("file") != f"story/{tid}.json"):
                raise DataError(f"index.json: trip {tid} has unexpected story entry")
        return trips

    def _check_summary(self, summary: Any) -> None:
        if not isinstance(summary, dict) or summary.get("schema_version") != SCHEMA_VERSION:
            raise DataError(f"summary.json: expected an object with schema_version {SCHEMA_VERSION}")

    def _check_models(self, models: Any) -> None:
        if not isinstance(models, dict) or models.get("schema_version") != SCHEMA_VERSION:
            raise DataError(f"models.json: expected an object with schema_version {SCHEMA_VERSION}")
        if not isinstance(models.get("models"), list) or not models["models"]:
            raise DataError("models.json: 'models' must be a non-empty list")

    def _check_trip(self, entry: dict, raw: bytes) -> None:
        tid = entry["id"]
        if len(raw) != entry.get("bytes"):
            raise DataError(f"trip {tid}: file is {len(raw)} bytes, index says {entry.get('bytes')}")
        try:
            trip = json.loads(raw)
        except ValueError as exc:
            raise DataError(f"trip {tid}: cannot parse: {exc}") from None
        if trip.get("schema_version") != SCHEMA_VERSION or trip.get("id") != tid:
            raise DataError(f"trip {tid}: schema_version or id does not match the index")
        for key in ("partition", "counts_towards_accuracy_claims", "has_prediction", "bbox"):
            if trip.get(key) != entry.get(key):
                raise DataError(f"trip {tid}: '{key}' differs between the trip file and index.json")
        if entry.get("n_points") is not None and trip.get("metrics", {}).get("n_points") != entry["n_points"]:
            raise DataError(f"trip {tid}: n_points differs between the trip file and index.json")
        for key in ("nodes", "network", "truth", "gps"):
            if key not in trip:
                raise DataError(f"trip {tid}: missing '{key}'")

    def _check_story(self, entry: dict, raw: bytes) -> None:
        tid = entry["id"]
        if len(raw) != entry["story"].get("bytes"):
            raise DataError(f"story {tid}: file is {len(raw)} bytes, index says {entry['story'].get('bytes')}")
        try:
            doc = json.loads(raw)
        except ValueError as exc:
            raise DataError(f"story {tid}: cannot parse: {exc}") from None
        if doc.get("schema_version") != SCHEMA_VERSION or doc.get("id") != tid:
            raise DataError(f"story {tid}: schema_version or id does not match the index")
        if doc.get("level") != entry["story"].get("level") or doc.get("level") not in ("full", "points"):
            raise DataError(f"story {tid}: level differs between the story file and index.json")
        for key in ("n_total", "n_shown", "stages", "inspector"):
            if key not in doc:
                raise DataError(f"story {tid}: missing '{key}'")
        if entry.get("n_points") != doc["n_total"] or entry.get("n_gps_shown") != doc["n_shown"]:
            raise DataError(f"story {tid}: n_total or n_shown differs from index.json")

    def _check_no_stray_files(self) -> None:
        on_disk = {p.stem for p in (self.data_dir / "trips").glob("*.json")}
        if on_disk != set(self.trips):
            raise DataError(f"trips/ and index.json disagree: {sorted(on_disk ^ set(self.trips))}")
        story_dir = self.data_dir / "story"
        story_on_disk = {p.stem for p in story_dir.glob("*.json")} if story_dir.is_dir() else set()
        if story_on_disk != set(self.stories):
            raise DataError(f"story/ and index.json disagree: {sorted(story_on_disk ^ set(self.stories))}")


def _data_dir() -> Path:
    override = os.environ.get("PATHSNAP_DATA_DIR")
    return Path(override) if override else DEFAULT_DATA_DIR


# Loaded at import time, not in a lifespan hook: serverless runtimes do not reliably run lifespan events, and a
# broken data folder should fail the cold start loudly instead of answering with half the data.
store = ReplayStore(_data_dir())


# ---------------------------------------------------------------------------------------------------------------------
# App

app = FastAPI(
    title="PathSnap replay API",
    description="Read-only replay of results the PathSnap pipeline already produced. No live inference.",
    version="1.0.0",
    docs_url=None,  # Swagger UI loads scripts from a CDN, which the site's Content-Security-Policy does not allow
    redoc_url=None,
    openapi_url="/api/openapi.json",
)

_origins = [o.strip() for o in os.environ.get("PATHSNAP_CORS_ORIGINS", "").split(",") if o.strip()]
if _origins:  # default: no CORS headers at all, i.e. same-origin only
    app.add_middleware(
        CORSMiddleware,
        allow_origins=_origins,
        allow_credentials=False,
        allow_methods=["GET", "HEAD", "OPTIONS"],
        allow_headers=["If-None-Match"],
        expose_headers=["ETag"],
        max_age=3600,
    )
if os.environ.get("PATHSNAP_GZIP") == "1":
    app.add_middleware(GZipMiddleware, minimum_size=1000)


@app.exception_handler(RequestValidationError)
async def _validation_error_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    """422 without echoing the offending input (same shape as api/main.py)."""
    errors = [{"where": ".".join(str(p) for p in e.get("loc", ())), "problem": str(e.get("msg", ""))[:120]} for e in exc.errors()]
    return JSONResponse(status_code=422, content={"detail": "Invalid request parameters.", "errors": errors})


@app.exception_handler(Exception)
async def _unexpected_error_handler(request: Request, exc: Exception) -> JSONResponse:
    """500 with a generic message; the details go to the server log only."""
    logger.exception("unhandled error on %s", request.url.path)
    return JSONResponse(status_code=500, content={"detail": "Internal server error."})


def _matches(if_none_match: str | None, etag: str) -> bool:
    if not if_none_match:
        return False
    if if_none_match.strip() == "*":
        return True
    candidates = [c.strip() for c in if_none_match.split(",")]
    return any(c == etag or c == "W/" + etag for c in candidates)


def _json_response(request: Request, doc: Doc) -> Response:
    headers = {"ETag": doc.etag, "Cache-Control": CACHE_CONTROL, "X-Content-Type-Options": "nosniff"}
    if _matches(request.headers.get("if-none-match"), doc.etag):
        return Response(status_code=304, headers=headers)
    return Response(content=doc.body, media_type="application/json", headers=headers)


TripId = PathParam(..., pattern=TRIP_ID_RE.pattern, description="8-digit trip id, e.g. 00000007")


@app.head("/api/health", include_in_schema=False)
@app.get("/api/health")
def health() -> JSONResponse:
    """Liveness check. Not cached, so a platform health check sees the real state."""
    body = {"status": "ok", "mode": MODE, "trips": len(store.trips), "data_version": store.data_version}
    return JSONResponse(body, headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})


@app.head("/api/trips", include_in_schema=False)
@app.get("/api/trips")
def list_trips(request: Request) -> Response:
    """The replay trips (id, partition, size, headline metrics), straight from index.json."""
    return _json_response(request, store.listing)


@app.head("/api/trips/{trip_id}/story", include_in_schema=False)
@app.get("/api/trips/{trip_id}/story")
def get_story(request: Request, trip_id: str = TripId) -> Response:
    """Optional story data for one trip (stages, per-fix scoreboard, decision inspector; schema in web/SCHEMA.md). Registered before the
    generic trip route, which would otherwise swallow the path."""
    if request.scope["path"] != f"/api/trips/{trip_id}/story":
        return JSONResponse(
            status_code=422,
            content={"detail": "Invalid request parameters.", "errors": [{"where": "path.trip_id", "problem": "Not an 8-digit trip id."}]},
        )
    doc = store.stories.get(trip_id)
    if doc is None:
        if trip_id in store.evaluator_ids:
            raise HTTPException(status_code=404, detail=f"Trip {trip_id} is an evaluator trip: metrics only, no geometry exists. See /api/summary.")
        if trip_id in store.trips:
            raise HTTPException(status_code=404, detail=f"Trip {trip_id} has no story data (only the ten student-test trips do). See /api/trips.")
        raise HTTPException(status_code=404, detail=f"Trip {trip_id} is not in this replay. See /api/trips.")
    return _json_response(request, doc)


# `:path` so that an encoded slash ("..%2f") reaches the validator and gets a 422 instead of falling through to a 404.
@app.head("/api/trips/{trip_id:path}", include_in_schema=False)
@app.get("/api/trips/{trip_id:path}")
def get_trip(request: Request, trip_id: str = TripId) -> Response:
    """One trip exactly as stored in web/api/data/trips/ (schema in web/SCHEMA.md)."""
    # Starlette's path matcher lets a trailing newline slip past `$`; the id must equal the raw path segment exactly.
    if request.scope["path"] != f"/api/trips/{trip_id}":
        return JSONResponse(
            status_code=422,
            content={"detail": "Invalid request parameters.", "errors": [{"where": "path.trip_id", "problem": "Not an 8-digit trip id."}]},
        )
    doc = store.trips.get(trip_id)
    if doc is None:
        if trip_id in store.evaluator_ids:
            raise HTTPException(
                status_code=404,
                detail=f"Trip {trip_id} is an evaluator trip: metrics only, no geometry exists. See /api/summary.",
            )
        raise HTTPException(status_code=404, detail=f"Trip {trip_id} is not in this replay. See /api/trips.")
    return _json_response(request, doc)


@app.head("/api/summary", include_in_schema=False)
@app.get("/api/summary")
def summary(request: Request) -> Response:
    """summary.json: aggregate figures, per-trip table and the verification log."""
    return _json_response(request, store.summary)


@app.head("/api/models", include_in_schema=False)
@app.get("/api/models")
def models(request: Request) -> Response:
    """models.json: the five-model comparison, the tuning pair and the HMM sigma and beta grid, copied from saved results."""
    return _json_response(request, store.models)


@app.api_route("/api/predict", methods=["GET", "POST"], include_in_schema=False)
@app.api_route("/api/predict/{rest:path}", methods=["GET", "POST"], include_in_schema=False)
def predict_not_offered() -> JSONResponse:
    """Live inference is deliberately not offered (see PREDICT_501)."""
    return JSONResponse(status_code=501, content={"detail": PREDICT_501}, headers={"Cache-Control": "no-store"})


@app.get("/", include_in_schema=False)
def root() -> dict:
    """Only reachable when this app is run on its own (Render, local); on Vercel '/' is the static site."""
    return {"service": "PathSnap replay API", "mode": MODE, "endpoints": ["/api/health", "/api/trips", "/api/trips/{id}", "/api/trips/{id}/story", "/api/summary", "/api/models"]}
