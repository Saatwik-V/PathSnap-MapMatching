# 02 - What changed (and why)

Branch `improve/resume-ready` against `main` (base `2e0d4b5`). Gap numbers (G1...) refer to [00-gap-analysis.md](00-gap-analysis.md).
Commit hashes are the ones on the branch at the time of writing; the final docs commit is listed by subject at the end.

## Summary table

| Area | Change | Why | Main files | Commit |
|---|---|---|---|---|
| Audit | pre-change gap analysis | evidence before edits | `docs/00-gap-analysis.md` | `c703b46` |
| Secrets/hygiene (G17) | `.gitignore` extended (`.env.*`, keys, data, caches, editors); offline secret scanner; ruff/mypy/pytest config; pinned dev tools | nothing secret is committed today, this keeps it that way and makes CI fail if it ever happens | `.gitignore`, `scripts/check-no-secrets.sh`, `pyproject.toml`, `requirements-dev.txt` | `2037af5` |
| Config (G4, G5, G10, G11) | `pathsnap_config.py`: single place for paths, seed 42, 12 feature names, projection constant, K, sigma, beta, 400 m cutoff, dataset discovery (`PATHSNAP_DATA_DIR`, `./data`, `./Student folder`). 14 scripts no longer hard-code `"Student folder/..."` | portability and one source of truth | `pathsnap_config.py` and all scripts that had default paths | `a90777f` |
| Leakage guard (G11) | `trip_grouped_splits()` wraps `GroupKFold` and raises if a trip is in both folds; used by the benchmark, Optuna and calibration | turns a convention into a checked rule; produces the same folds as before (tested) | `model_training/splits.py`, `train_5_models.py`, `tune_optuna.py`, `calibrate_model.py` | `a90777f` |
| Model safety (G7) | `model_io.py`: SHA-256 manifest verified before `joblib.load`, model cached per process; manifest of the two committed models | pickles can execute code; model was reloaded on every request | `model_io.py`, `results/model_checksums.sha256`, `.gitattributes`, `scripts/update_model_checksums.py` | `a90777f` |
| Decoder | `decode_viterbi` returns `best_log_prob`, rejects empty input; vectorised great-circle distances; typed. **Outputs are bit-identical to before** (checked against the original code on synthetic trips) | testable probability; clearer errors | `hmm_viterbi/viterbi.py` | `a90777f` |
| API hardening (G5, G6, G13, G14) | trip id must be 8 digits (422, input not echoed); unknown trip 404; unprocessable 422; no model/data/failed checksum 503; unexpected 500 with a generic message (details only in the log); CORS credentials off, origins via `PATHSNAP_CORS_ORIGINS`; removed `C:\\Users\\Vikas\\...` paths; `/health` reports model and dataset status and no longer says `pre_lunch_checkpoint`; `/trips` no longer returns the server path; vectorised arc lookups | see gap table | `api/main.py`, `api/utils.py`, `deployment/setup_network.md` | `be87b26`, `834fa9e` |
| Metric consistency (G2) | `route_continuity` in the API is now the strict directed rule used in the README; the old "shares any node" value is returned as `route_continuity_undirected`. Same code path as `hmm_viterbi.route_continuity_pct` | two definitions under one name; the old one scored a U-turn onto the opposite twin as connected | `api/utils.py`, `api/main.py` | `be87b26` |
| Bug found by tests | candidate generation crashed for road graphs with fewer arcs than K; empty trip files gave 500 | edge cases | `data_processing/candidate_gen.py`, `api/utils.py` | `834fa9e` |
| Code quality (G13) | ruff and mypy clean; unused `max_radius_m`, unused variables and imports removed; import order; no behaviour change | linted, typed code | many | `834fa9e`, `a90777f` |
| Broken link (G5) | demo guide linked to `file:///Users/saatwik/...` | fixed to a relative link | `docs/LIVE_DEMO_RUN_GUIDE.md` | `834fa9e` |
| Tests (G1) | pytest suite, synthetic dataset generator, fixtures: geometry/candidates on hand-computed roads, features, Viterbi (hand probability and brute-force cross-check), gap repair, HMM sweep edge cases, metrics, API contract, model integrity, splits, end-to-end, determinism, training and Optuna smoke runs, demo viewer, docs links, Docker files, secret scan | the project had none | `tests/`, `pathsnap_toy.py` | `21e50d9`, `d87ff78`, `63db666`, docs commit |
| Proof the tests bite | `scripts/sanity_break.py` applies 18 deliberate breakages and runs the relevant tests; first run caught 17/18 (projection clamping was untested), a test was added, now 18/18 | rule: tests must fail when code is broken | `scripts/sanity_break.py`, `docs/results/sanity-breaks.txt` | `21e50d9`, `d87ff78`, `63db666` |
| Reproducibility (G4, G10) | `make reproduce-small`: model checksum, re-score of the committed model on the committed 10-trip features (matches `results/tuned_vs_untuned.csv`), README number check, twice-run determinism of a small grouped CV. `make api` serves synthetic trips so the API runs with no dataset | the course data is not in the repo | `scripts/reproduce_small.py`, `scripts/verify_headline_numbers.py`, `Makefile` | `21e50d9`, `0a76fc0` |
| Numbers verified | README table recomputed from `results/*` (11 checks passed) plus bootstrap intervals and sign test | no unverifiable claims | `docs/results/headline-numbers.md` | `21e50d9` |
| Methodology audit | written up honestly | task requirement | `docs/06-methodology-audit.md`, `scripts/check_partition_overlap.py` | `21e50d9`, docs commit |
| Demo | offline Leaflet-free viewer (canvas, no CDN) of a real trip from committed results + Playwright screenshot | striking, honest visual for the README | `scripts/build_demo_map.py`, `scripts/screenshot_demo.py`, `docs/demo/` | `57eb5fc` |
| Packaging | Makefile (`setup test lint typecheck secrets check reproduce-small api ui demo-map ...`), Dockerfile (non-root, lock file, healthcheck), docker-compose (read-only data mount, dropped capabilities), `.dockerignore` | one-command workflow; Docker not executed | `Makefile`, `Dockerfile`, `docker-compose.yml`, `.dockerignore` | `0a76fc0` |
| CI | GitHub Actions: secret scan, ruff, mypy, pytest + coverage, reproduce-small, demo build. Each command was run locally | | `.github/workflows/ci.yml` | `9e05494` |
| Docs and README | `docs/00`-`06`, docs index (original team plan kept below the index), rewritten root README (banner, video and flow diagram kept) | handover and resume | `README.md`, `docs/` | docs commit |

## Things deliberately NOT changed

* Label definition and the accuracy metric (set membership): changing them invalidates every number; documented instead (G3).
* Model files, result CSVs, plots, the PDF report and the 17.5 MB `test_features.csv`: kept (G8). `results/hmm_vs_classifier.csv` is a stale single-row file, left in place.
* `docs/saatwik.md`, `uttam.md`, `vikas_*.md`, the grill guides and the technical report text: not rewritten; one broken file link fixed.
* Streamlit UI logic: only the dataset path now comes from the config. It still uses `st.components.v1.html`, which Streamlit marks deprecated.
* The project is released under the MIT licence (`LICENSE`).

## Verified behaviour changes a user can notice

| Before | After |
|---|---|
| `POST /predict/99999999` -> 500 with a server path in the message | 404 `Trip 99999999 not found on this server.` |
| `POST /predict/abc` -> 500 | 422 `Invalid request parameters.` |
| 300-character id accepted and echoed back | 422, not echoed |
| `OPTIONS /health` from any origin: `allow-origin: <that origin>`, `allow-credentials: true` | no credentials header |
| continuity 100 for `[0, 1, 2]` where arc 1 is the opposite twin of arc 0 | 50.0 (`route_continuity`), legacy 100.0 in `route_continuity_undirected` |
| model unpickled on every request, no integrity check | loaded once, SHA-256 checked first |
| `/health` always "healthy" with `pre_lunch_checkpoint` | "healthy" or "degraded" with model and dataset info |

## Notes on the commit history

* The commit message of `21e50d9` says "127 tests"; that was the count when it was written. The final count is in [results/test-run.txt](results/test-run.txt) and in the README.
* Commits do not rewrite history; each one passes the tests that existed at that point (the docs-link and Docker-file tests were added in the final docs commit together with the files they check).
* Final commits: `docs: ...` (docs 00-06, README, evidence files) and `test: repository hygiene ...`.

## Licence and wording of the performance claims (later change)

* `LICENSE` added (MIT). The dataset is not in the repository and keeps its own terms.
* The evaluator dry run is now described as what it was: **86.3% accuracy, not blind**, with its 99.1% continuity left out of the headline numbers because it used an older, looser continuity rule that cannot be compared with the strict 99.0%. The old figure is still in the technical report and in the course-era grill guides, which I left as written; the README and `docs/GUIDE.md` are the current statement of the numbers.
