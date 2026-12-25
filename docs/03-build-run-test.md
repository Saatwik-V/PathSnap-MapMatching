# 03 - Build, run and test (step by step)

Everything below was executed in this repository's working copy on **Ubuntu (Linux x86_64, Python 3.13)**. The macOS commands are the same, but I could not run macOS here;
the differences are called out. Nothing in this guide needs the course dataset except the sections marked **(needs dataset)**.

## 0. Prerequisites

| Tool | Version | macOS (Apple Silicon M4) | Ubuntu 24.04 |
|---|---|---|---|
| Python | 3.12 or newer (developed on 3.13; the lock file was built on 3.13.7) | `brew install python@3.13` | `sudo apt install python3 python3-venv python3-pip` (24.04 ships 3.12, which works) |
| git, make | any recent | `xcode-select --install` | `sudo apt install git make` |
| Docker (optional) | 24+ | Docker Desktop | `sudo apt install docker.io` |
| Chromium for the screenshot (optional) | via Playwright | `playwright install chromium` | `playwright install --with-deps chromium` |

Apple Silicon note: every pinned package has arm64 wheels on PyPI at the pinned versions as far as I know, but I could not test an M4 install. If `pip install -r requirements-lock.txt` complains about a version on your Python, use `pip install -r requirements.txt` (flexible ranges) and re-run `make test`.

## 1. Get the code and install (one command)

```bash
git clone https://github.com/Saatwik-V/PathSnap-MapMatching.git
cd PathSnap-MapMatching
git checkout improve/resume-ready     # until the pull request is merged
make setup                            # creates .venv, installs requirements-lock.txt + requirements-dev.txt
```
`make setup` is just: `python3 -m venv .venv`, `.venv/bin/pip install -r requirements-lock.txt -r requirements-dev.txt`.
Expected end of output: `Successfully installed ... fastapi-0.163.2 ... scikit-learn-1.9.1 ...`. First install takes a few minutes (streamlit, scikit-learn, scipy are large).

## 2. Run all checks (what CI runs)

```bash
make check          # = ruff + mypy + secret scan + the whole test suite
```
Individual targets: `make lint`, `make typecheck`, `make secrets`, `make test`, `make test-fast` (skips the slower tests).
Expected: `All checks passed!`, `Success: no issues found in 13 source files`, `OK: no secrets found in N files.`, and the pytest summary. Actual counts and timings from my run are in
[results/test-run.txt](results/test-run.txt).

## 3. Reproduce the numbers without the dataset

```bash
make reproduce-small      # about 20 s
make verify-numbers       # rewrites docs/results/headline-numbers.md
```
`reproduce-small` ends with `ALL CHECKS PASSED` after checking: model checksums; the tuned model re-scored on the committed 10-trip feature file gives Top-1 84.99%, macro F1 0.7937, log loss 0.4719 (equal to `results/tuned_vs_untuned.csv`);
all 11 README numbers; and a two-run determinism check of a small grouped cross-validation. What it cannot do: retrain the 80-trip model or re-run the HMM on real roads (needs the dataset).

## 4. Run the API

Without the course data (synthetic trips, for trying the system):
```bash
make api                  # writes data/toy (git-ignored) and starts http://127.0.0.1:8000
# in a second terminal:
curl -s localhost:8000/health
curl -s localhost:8000/trips                       # {"trips":["00000007"],"count":1}
curl -s -X POST localhost:8000/predict/00000007 | python3 -m json.tool | head -30
```
Interactive docs: <http://127.0.0.1:8000/docs>. Every prediction prints a banner (trip, sizes, scores, latency) in the server terminal. The numbers on toy data are meaningless (the synthetic roads are easy).

With the real dataset **(needs dataset)**: put the course folder at `./Student folder/` (it must contain `train/`, `student_test/`, `evaluator_test/`) or point at it:
```bash
export PATHSNAP_DATA_DIR="/path/to/Student folder"
.venv/bin/uvicorn api.main:app --host 0.0.0.0 --port 8000     # 0.0.0.0 so the second laptop can reach it
```
The data layout (`.track .nodes .arcs .route` per trip folder) is described in `pathsnap_config.py`.

Error responses to expect: `422` trip id is not 8 digits, `404` no such trip, `503` no data / no model / failed model checksum, `500` generic (details only in the server log).

## 5. Run the evaluator interface (needs the API running)

```bash
make ui                   # streamlit run ui/app.py  -> http://localhost:8501
```
Enter the API address in the sidebar (default `http://localhost:8000`). The UI also reads the trip files locally to draw the map, so the same dataset folder (or `PATHSNAP_DATA_DIR`) must exist on that machine;
for `make api` data, run `PATHSNAP_DATA_DIR=data/toy make ui`. I ran the UI headlessly against the toy API with Streamlit's test harness (it renders the score cards and the map without exceptions); I did not click through it in a real browser.

## 6. The demo viewer

```bash
open docs/demo/pathsnap_demo_trip_00000007.html        # macOS;  Ubuntu: xdg-open ...
make demo-map TRIP=00000007                            # rebuild it from results/maps (any student-test trip id that has a map)
make demo-screenshot                                   # rebuild + render the PNG (needs: playwright install chromium)
```
The viewer is one HTML file with no internet dependency. Controls: drag to pan, wheel to zoom, **!** jumps to a cluster of wrong arcs, the slider replays the drive.

## 7. Docker (not executed by the author)

```bash
make toy-data
PATHSNAP_DATA_HOST=./data/toy docker compose up --build
curl localhost:8000/health
```
There was no Docker daemon in the authoring environment, so the image was never built. The checks in `tests/test_repo_hygiene.py` verify the files statically (non-root user, pinned base image, health check, read-only data mount, no secrets, every `COPY` source exists). If the build fails, the most likely cause is a missing file in a `COPY` line.

## 8. Rebuilding everything from raw data **(needs dataset)**

```bash
python3 scripts/check_partition_overlap.py                     # no trip may be in two partitions
python3 feature_engineering/extract_features.py                # writes results/train_features.csv (~208 MB, git-ignored) and test_features.csv
python3 model_training/train_5_models.py                       # five-model benchmark
python3 hyperparameter_optimisation/tune_optuna.py --trials 30
make model-checksums                                           # refresh the integrity manifest after retraining
python3 hmm_viterbi/tune_hmm_params.py
python3 hmm_viterbi/viterbi.py --base_dir "Student folder/student_test" --n_trips 10 --output results/hmm_vs_classifier_studenttest.csv
```
These need hours of compute for the full study (Optuna alone took about 14 minutes in the original run: `results/optuna_best_params.json`). I ran the scripts only on the synthetic toy data (`tests/test_training_scripts.py`).

## 9. Secrets

There are no secrets in this project and none are needed. `.env` files are git-ignored; `make secrets` (and CI) fail if a key, token, private key or `.env` file is committed. The only environment variables are `PATHSNAP_DATA_DIR`, `PATHSNAP_CORS_ORIGINS`, `PATHSNAP_NODE_NAME` and `PATHSNAP_STRICT_MODELS`; none holds a secret.

## 10. Common errors

| Symptom | Cause | Fix |
|---|---|---|
| `ModuleNotFoundError: No module named 'pathsnap_config'` | running a script from outside the repo root or with the wrong interpreter | `cd` to the repo root; use `.venv/bin/python` |
| `/trips` returns 503 | no dataset found | set `PATHSNAP_DATA_DIR` or run `make api` (toy data) |
| `/predict` returns 503 "integrity check" | a `.joblib` file differs from `results/model_checksums.sha256` | `git checkout results/*.joblib`; if you retrained on purpose run `make model-checksums` |
| `InconsistentVersionWarning` / pickle error when loading the model | different scikit-learn version than the pinned one | install from `requirements-lock.txt` |
| `playwright` not found for the screenshot | optional tool not installed | `pip install playwright && playwright install chromium` |
| Port 8000 busy | another server | `make api PORT=8001` |
| Laptop 2 cannot reach Laptop 1 | firewall, `127.0.0.1` binding, client isolation | see `deployment/setup_network.md` |
