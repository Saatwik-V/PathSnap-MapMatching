# 00 - Gap analysis (written BEFORE any code was changed)

This is the audit I did on the repository as it stood at commit `2e0d4b5` (`main`, "Phone-friendly banner and flow diagram").
Everything below was found by reading the code and running commands; the evidence column says where. The last column
says what happened to each gap afterwards (the details are in [02-what-changed.md](02-what-changed.md)).

Legend for the last column: **Fixed** = changed in this branch, **Documented** = cannot or should not be fixed in code, written up
honestly instead, **Open** = left alone on purpose (with the reason).

## How I audited

```bash
git ls-files | wc -l                               # 102 tracked files, no tests/, no CI, no Makefile, no Dockerfile, no LICENSE
git ls-files -z | xargs -0 du -k | sort -rn | head # biggest tracked files
grep -rnE "C:\\\\|/Users/|Student folder" --include=*.py --include=*.md .   # hard-coded and machine-specific paths
python -m venv /tmp/venv && pip install -r requirements-lock.txt            # does the pinned set even install? (yes, Python 3.13)
```

I also generated a small **synthetic** road network and trips (`pathsnap_toy.py`, written for the audit and kept in the repo) and drove the
unchanged API with FastAPI's `TestClient` to see how it behaves on good and bad input. The course dataset itself (`Student folder/`) is **not in
the repository and not available in my sandbox**, so I could not re-run training or the real evaluation; see gap G4.

## Ranked gaps

| # | Severity | Gap | Evidence | Outcome |
|---|---|---|---|---|
| G1 | High | **No automated tests at all and no CI.** A student reading the repo cannot tell whether a change broke anything. | `git ls-files` shows no `tests/`, no `.github/`; no pytest config | **Fixed**: pytest suite + GitHub Actions workflow |
| G2 | High | **The API's "Route Continuity" is looser than the number the README advertises.** `api/utils.py:compute_route_continuity` counts two arcs as connected if they share *any* node, so driving a street and then its opposite-direction twin counts as connected. The README's 99.0% uses the strict directed rule in `hmm_viterbi/viterbi.py:route_continuity_pct`. | Minimal case I ran: arcs `0->1`, `1->0`, `1->2`, sequence `[0,1,2]`: API gives **100.0**, library gives **50.0**. Code: `api/utils.py` lines 148-153 vs `viterbi.py` `route_continuity_pct`. The evaluator dry run (99.1%) in the README was produced through the API, i.e. with the looser rule. | **Fixed** (API now reports the strict number, loose one kept as a separate, clearly named field). The 99.1% evaluator figure is annotated in the README: it cannot be re-measured without the evaluator data |
| G3 | High | **"Accuracy" is arc-set membership, not "right road at the right moment".** A candidate is labelled correct (`label_y=1`) if its arc id appears *anywhere* in the ground-truth `.route`; pointwise accuracy uses the same rule. A road the vehicle drives later (or earlier) counts as correct for a GPS point that is nowhere near it. `results/data_quality_notes.md` item 2 says a *temporal window* alignment is used; the code does not do that. | `data_processing/candidate_gen.py` line `is_true_route = 1 if arc_id in route_arcs else 0`; `hmm_viterbi/viterbi.py` `pointwise_accuracy`. | **Documented** in [04-design-decisions.md](04-design-decisions.md) and the README. Not changed: changing the label would invalidate every trained model and every published number, and the raw data needed to retrain is not available here |
| G4 | High | **Raw data is not in the repo and nothing explains how to get it or what to do without it.** Every script defaults to `"Student folder/train"`; without it, nothing runs and there is no small sample. | `.gitignore` excludes `Student folder/`; `"Student folder"` appears 31 times in 14 .py files | **Fixed**: one config module (`pathsnap_config.py`), documented data layout, synthetic toy dataset (`make toy-data`) so the pipeline and API run anywhere. **Documented**: the real dataset is course material, I do not know its public source; see questions in the report |
| G5 | High | **Machine-specific paths in the API.** `api/utils.py` hard-codes `C:\Users\Vikas\Downloads\Student folder\...` (and the Windows strings contain a stray `\"` that only works because the code later deletes quotes). `docs/LIVE_DEMO_RUN_GUIDE.md` links to `/Users/saatwik/Documents/...`. | `api/utils.py` lines 41-42 and 99-101; `docs/LIVE_DEMO_RUN_GUIDE.md` line 111 | **Fixed** |
| G6 | High | **API input validation and error handling.** `trip_id` is an unvalidated path parameter that is joined onto a file-system path; an unknown trip returns **500** (should be 404) and echoes the input back; any exception text (which can contain server file paths) is returned to the client; CORS reflects any origin *with credentials*. A 300-character id is accepted and echoed. | Baseline run with `TestClient`: `POST /predict/99999999` -> `500 {"detail":"Trip folder for trip ID '99999999' not found in /tmp/toy."}`; `OPTIONS /health` with `Origin: http://evil.example` -> `access-control-allow-origin: http://evil.example`, `allow-credentials: true`. | **Fixed** |
| G7 | Medium | **Models are `joblib` (pickle) files loaded with no integrity check.** Loading an untrusted pickle executes code. The API does not take the path from the user, but a replaced file in `results/` would run. The model is also re-loaded from disk on **every** request. | `hmm_viterbi/viterbi.py:load_classifier`, called from `prepare_trip_context` per request | **Fixed**: SHA-256 manifest verified before load, cached load, warning in docs. **Documented**: pickle remains pickle |
| G8 | Medium | **Large generated artefacts in git.** `results/test_features.csv` is 17.5 MB; `best_tuned_model.joblib` 1.4 MB; `report/PathSnap_Technical_Report.pdf` 8 MB; ten 0.3-0.9 MB Folium HTML maps. | `git ls-files -z | xargs -0 du -k | sort -rn` | **Kept, on purpose.** `test_features.csv` cannot be regenerated without the raw data and the README/report results depend on it; the models are what the API serves. No history rewrite. Documented in [04-design-decisions.md](04-design-decisions.md) |
| G9 | Medium | **Stale / mislabelled results.** `results/hmm_vs_classifier.csv` holds a single old row (trip `00000001`, 6-feature era) that nothing reads but `viterbi.py`'s default `--output` would overwrite. The API's `macro_f1`, `precision`, `recall` are **set-overlap scores between predicted arcs and route arcs**, not classification macro F1 as the name suggests. | `results/hmm_vs_classifier.csv`; `api/utils.py:compute_ground_truth_metrics` | **Documented** (field names kept so the Streamlit UI and the saved JSON keep working; meaning explained in docs and in the code docstring). The stale CSV is left in place and listed as stale |
| G10 | Medium | **Reproducibility.** Dependencies have a flexible file and an exact lock (good) but no dev/test file; no one-command run; defaults depend on the current working directory; seeds are fixed (`random_state=42`, `TPESampler(seed=42)`) but in 8 separate places. | `requirements*.txt`; `grep -rn "random_state\|seed"` | **Fixed**: `Makefile`, `requirements-dev.txt`, `SEED` in `pathsnap_config.py`, determinism test |
| G11 | Medium | **Duplicated constants.** The 12-feature list is copy-pasted into three files; the projection constant `111139.0` appears in three; the grouped split is built three times with no check that it really separates trips. | `grep -n "FEATURE_COLS = \[" -r .` | **Fixed** (single source) |
| G12 | Medium | **Candidate generation is by arc *midpoint*.** The KD-tree indexes arc midpoints, so a very long arc whose midpoint is far from the GPS point can be missed even though the point lies right beside it. `data_quality_notes.md` says "top-150 neighbours" are fetched first; the code takes K=10 straight from the tree. In `results/direction_error_analysis.csv`, `no_true_candidate_share` is 0.4% to 5.2% on student-test trips: a ceiling no decoder can beat there. | `data_processing/candidate_gen.py` (`tree.query(..., k=k_candidates)`) | **Documented**; unit test shows the effect on a toy road; not changed (changes every feature table) |
| G13 | Medium | **Hackathon leftovers in code**: unused `max_radius_m` argument, `pre_lunch_checkpoint` in `/health`, `trip_id` argument that is accepted but unused, `track_df/nodes_df/arcs_df` arguments that are "accepted but not reused". `iterrows()` over hundreds of thousands of arcs in the API. | `api/main.py`, `api/utils.py`, `data_processing/candidate_gen.py` | **Fixed** where it was safe; the old call signatures were kept |
| G14 | Low | **No `/health` model check, no request size or time limits, no typed code, no linter config.** | - | **Fixed**: health reports model + dataset status; ruff + mypy config |
| G15 | Low | **No LICENSE file.** Nobody may legally reuse the code; recruiters may ask. | `ls` | **Open**: choosing a licence is the owner's decision; flagged as a question |
| G16 | Low | **README is correct but says little about how to try it without the dataset, and there is no picture of an actual route.** | README | **Fixed**: rewritten README, demo viewer, screenshot |
| G17 | Info | **Secrets scan:** no `.env`, key, token or password found in the working tree. `.gitignore` ignored `.env` but not `.env.*`, key files, data dirs or coverage output. | `git ls-files | grep -iE "\.env|\.pem|\.key"` (no output); `grep -rniE "password|secret|token|api[_-]?key"` only hits prose | **Fixed** (`.gitignore`, `scripts/check-no-secrets.sh`, CI step) |

## What is solid already (kept)

* All validation is `GroupKFold` grouped by trip (checked in `train_5_models.py`, `tune_optuna.py`, `calibrate_model.py`).
* Seeds are fixed everywhere sklearn or Optuna use randomness.
* Headline numbers match the saved result files (verified, see [docs/results/headline-numbers.md](results/headline-numbers.md)).
* The README already says 99.0% continuity only means "connected", not "correct".
* The evaluator partition is kept out of training and tuning by design, and the API refuses to return reference geometry for it.
* Team attribution and the course framing are accurate; I kept them.

## What I could not check, and why

* Whether any `student_test` / `evaluator_test` trip also appears in `train` (needs the raw data; `scripts/check_partition_overlap.py` was written to do it when the data is present).
* Anything that needs the raw `.track/.nodes/.arcs` files from the course: retraining, the HMM sweep, EDA, evaluator numbers.
* Docker (no daemon in the sandbox) and GitHub Actions (cannot run here).
