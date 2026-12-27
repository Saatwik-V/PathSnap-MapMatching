# 08 - Live demo architecture

The public demo is a **replay viewer**: a static page plus one small read-only Python function. It shows what the real PathSnap pipeline already produced for 10 held-out
trips and 1 training trip. It does **not** run the model on anything. This note says what is deployed, why, what I measured, and what I could not check.

## What is deployed

| Part | What | Where in the repo |
|---|---|---|
| Frontend | static single-page app (Leaflet map with OpenStreetMap raster tiles, no third-party scripts) | `web/src/`, `web/index.html` |
| API | FastAPI app, five read-only `GET` endpoints | `web/api/index.py` |
| Data | the replay files (about 1.6 MB), format in [`web/SCHEMA.md`](../web/SCHEMA.md), built by `scripts/build_replay_data.py` | `web/api/data/` |
| Config | rewrites, bundling, security headers | `web/vercel.json` |
| Fallback | the same API as a Render web service | `render.yaml` |

Endpoints (the contract the frontend relies on):

| Endpoint | Returns |
|---|---|
| `GET /api/health` | `{"status":"ok","mode":"replay","trips":11,"data_version":"..."}` |
| `GET /api/trips` | `index.json` (id, partition, size, headline metrics per trip) plus `"mode":"replay"` |
| `GET /api/trips/{id}` | one trip file exactly as stored; `id` must match `^[0-9]{8}$` |
| `GET /api/summary` | `summary.json` (aggregates, per-trip table, the build's verification log) |
| `GET /api/models` | `models.json` (five-model comparison, tuning pair, HMM sigma and beta grid; copied from saved CSVs) |
| `POST /api/predict` | **501**, on purpose (see below). Not in the OpenAPI schema |

Errors use the same shape as the original local API (`api/main.py`): `{"detail": "..."}`; a malformed id is 422 and the reply never repeats the input back; an
unknown but well-formed id is 404. Data responses carry an `ETag` (a hash of the stored bytes) and honour `If-None-Match` (304), and
`Cache-Control: public, max-age=300, s-maxage=3600, stale-while-revalidate=86400`. The data only changes when I redeploy.

## Why replay, and what that honestly means

The model needs the raw tracks and full road networks of the UE24CS352A course dataset. That dataset is not in this repository, and I have not confirmed with the course staff that I may redistribute it. It appears to be the public Kubicka et al. dataset (CC BY-SA 4.0), which does allow adapted copies with credit and the same licence, so the replay files carry that credit and licence
(see [`web/api/data/ATTRIBUTION.md`](../web/api/data/ATTRIBUTION.md) for the basis and what is still an inference). So a public site cannot take a new trip and
route it. What it can do is replay results that are already saved in this repository from the real pipeline.

That has consequences I do not want to hide:

* Every route on the page was computed earlier, offline. Nothing is computed when you click.
* It cannot show a trip that is not in the replay, and `POST /api/predict` answers 501 with a message saying so. I kept the route so that a client that tries it gets a clear
  answer instead of a 404 that looks like a bug.
* The 10 student-test trips were used to choose the HMM sigma and beta, so the 88.9% shown is a development result. The training trip has no PathSnap route and counts for nothing.
  The caveats list in [07-replay-data.md](07-replay-data.md) and [06-methodology-audit.md](06-methodology-audit.md) applies unchanged.

## Why Vercel

* It serves the static build and one Python function from the **same origin**, so the page calls `/api/...` with no CORS setup and no second URL to keep in sync.
* The Hobby tier is free. Note that Hobby is for **non-commercial, personal use**; this is a portfolio demo, and if that ever changes the plan has to change too.
* The function is tiny, so cold starts are short (numbers below), and the CDN caches the responses for an hour.

## Why FastAPI

The project already has a FastAPI API (`api/main.py`) with a defined error contract. The replay API keeps the same framework, the same `{"detail": ...}` errors and the same
8-digit id check, so someone who knows one knows the other. It depends on `fastapi` and what comes with it, and nothing else: no numpy, pandas or scikit-learn, because nothing is computed.
The original API is untouched and is still what runs the real pipeline locally.

## Why Render is only the fallback

`render.yaml` describes the same app as a Render free web service (`uvicorn web.api.index:app --host 0.0.0.0 --port $PORT`, health check `/api/health`). I did not deploy it.
It is the fallback because a free Render service **sleeps after about 15 minutes without traffic** and the first request afterwards takes **about a minute** (Render's documented behaviour; I did not
measure it). It also serves only the API, so the frontend would need another host and `PATHSNAP_CORS_ORIGINS` set to that origin.

## Safety and limits

* No secrets exist or are needed. There are no write endpoints (a test asserts the OpenAPI schema has only `GET`, and `PUT`/`PATCH`/`DELETE` return 405).
* Trip ids are checked against `^[0-9]{8}$` before any lookup, and the data is held in a dict keyed by the ids in `index.json`, so a path is never built from user input. Tests cover `..%2f`, encoded backslashes,
  NUL, a trailing newline and non-ASCII digits.
* **There is no rate limiting in the app.** I leave that to the platform (Vercel's own protections, and the CDN cache absorbs repeated reads). If the demo is abused I would rather turn it off than build limiting here.
* CORS is off by default (same origin). Set `PATHSNAP_CORS_ORIGINS` to a comma-separated list to allow specific origins (the Render case).
* `web/vercel.json` sets a Content-Security-Policy and other headers on the static site: scripts and connections only from the site itself, images from the site, `data:`, `blob:` and
  `https://*.tile.openstreetmap.org`. `style-src` allows `'unsafe-inline'` because the map library sets inline styles; I would tighten it if the frontend turns out not to need it.
  Map tiles go straight from the visitor's browser to OpenStreetMap, which sees the visitor's IP address; the page must show the OpenStreetMap attribution.
* Swagger UI is disabled (it loads scripts from a CDN, which the policy forbids); `/api/openapi.json` is available.

## What I measured

All on this sandbox, so treat the times as indicative.

| Measurement | Result |
|---|---|
| Dependencies installed into a clean directory (`pip install --target`, Python 3.13) | 11 MB (`du -sh`), 11 packages, all of them FastAPI's own dependencies |
| Whole function bundle from `vercel build` run locally (Python 3.12) | 1,112 files, 38.5 MB uncompressed: 1.6 MB data, about 36.8 MB of packages. About 22 MB of that (uvloop, httptools, `vercel_runtime`) is added by Vercel's runtime, not by my requirements |
| Data in memory | about 1.6 MB, held as the original bytes |
| Cold start of the module (import FastAPI, read and validate all 12 files) | about 290 ms, of which FastAPI's import is about 240 ms and loading and validating the data about 22 ms |
| One request after start | 0.3 to 0.6 ms for cached bodies in-process (no network) |
| Largest response (trip 00000076) | 220 KB raw, 74 KB gzip. Platform limits are far above this |

Vercel's real cold start also includes starting the container and the runtime, which I could not measure from here. The Vercel Hobby function limits I relied on are the ones I remember, not ones I checked today.

## How the bundling was verified (and what was not)

Run locally with the Vercel CLI (it only needs the npm registry): `vercel build` on a copy of `web/` with a placeholder `.vercel/project.json`. This is what it showed:

* It picked `api/index.py`, variable `app`, runtime Python 3.12, and wrote the route table: the `/api/(.*)` rewrite to `/api/index`, and my headers as `continue` rules.
* `api/data/**` is in the function's file map (`includeFiles` worked): all 11 trips, `index.json`, `summary.json`, `MANIFEST.json`, `ATTRIBUTION.md`.
* I then rebuilt the function's file set from that map, imported it with the build's Python 3.12 and **only those files**, and called the app through ASGI: health, list, a trip, a 404 and the 501 all answered correctly.

**Not verified:** anything that needs Vercel's servers. I could not deploy, so I have not seen the function answer behind Vercel's edge, confirmed that the incoming request path
reaches FastAPI as `/api/trips` after the rewrite (every example I know of works that way, and the routes are registered with the `/api` prefix to match), measured a real cold start,
or checked the current Hobby limits or the dashboard wording. `vercel dev` needs a login, which this sandbox cannot do. The first deploy is the real test: open `/api/health`.

## Running it

From the repository root, with `pip install -r web/requirements-dev.txt`:

```
uvicorn web.api.index:app --port 8000        # then open http://127.0.0.1:8000/api/health
pytest --noconftest tests/test_web_api.py tests/test_replay_data.py
python scripts/build_replay_data.py --check   # the data files are up to date with results/
```

`--noconftest` is there because `tests/conftest.py` imports the ML stack (scikit-learn, pandas), which the web CI deliberately does not install; these two test files do not use its fixtures.

Environment variables (all optional): `PATHSNAP_CORS_ORIGINS`, `PATHSNAP_GZIP=1` (compress in the app; Vercel compresses by itself), `PATHSNAP_DATA_DIR`.
The app loads and validates all data when it is imported, and refuses to start if a file is missing, does not parse, or disagrees with `index.json`.

## Deploying from the Vercel dashboard

Import the repository and set **Root Directory** to `web`. Leave the build settings to the framework preset of the frontend (Vite: build `npm run build`, output `dist`) and do not add a `builds` section to
`vercel.json`, which would switch off automatic detection. There is no environment variable to set and no secret. CI (`.github/workflows/web-ci.yml`) only checks; it does not deploy.
