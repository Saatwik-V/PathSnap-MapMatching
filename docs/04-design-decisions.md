# 04 - Design decisions, alternatives, trade-offs, known limitations

Decisions marked **(original)** were made by the team during the hackathon and are documented here from the code and the report; decisions marked **(this pass)** were made in the hardening work.

## Modelling

| Decision | Why | Alternatives considered | Trade-off / honest note |
|---|---|---|---|
| **(original)** Score candidate arcs with a classifier, then decode with an HMM | the classifier learns what a "good match" looks like from 12 features; the HMM adds the whole-trip consistency the classifier cannot see | classic HMM with hand-set emission only; deep sequence models | classifier probabilities are only loosely calibrated; isotonic calibration was tried (better log loss, no accuracy gain, ~60x larger model; `results/calibration_comparison.csv`) and not adopted |
| **(original)** Five model families, trip-grouped CV | course requirement and the right way to compare | random row splits (leaky) | all five land within about 0.04 test macro F1; the model choice matters much less than the decoder |
| **(original)** Tune HistGradientBoosting rather than the (slightly better) MLP | MLP CV F1 0.7952 vs 0.7908, but ~19x slower to train, which made a 30-trial Optuna search take minutes rather than hours | tune the MLP; pick by CV F1 alone | tuning gain is small (+0.006 CV F1, +0.11 Top-1 points). The decision is defensible on cost, not on accuracy |
| **(original)** Emission = P(classifier) x exp(-d^2 / 2 sigma^2); transition = exp(-abs(d_graph - d_gps) / beta) | simple, explainable, each term has a physical meaning (GPS noise scale, tolerance between driven and straight-line distance) | learned transition model; speed-aware or heading-aware transitions | no term discourages switching to the opposite-direction twin, which is the main residual error |
| **(original)** sigma = 25 m, beta = 50 m chosen by a 4 x 5 grid on the student-test trips | cheap, reuses cached graph searches | cross-validation over train trips | selected on the same 10 trips that report the score: a development result (see [06](06-methodology-audit.md)) |
| **(original)** Gap repair after Viterbi, bounded to 400 m | guarantees a drivable connected route without touching the per-point answer; reported separately so the HMM's own 90.4% continuity is not hidden | add a connectivity constraint inside Viterbi | continuity 99.0% is mostly *by construction*; it measures connectedness, not correctness. 64 gaps (of 1,703) stay unrepaired |
| **(original)** Candidates by KD-tree over arc midpoints, K = 10 | arcs per trip reach 300k; midpoint index is fast | exact point-to-segment search with an R-tree | a long arc can be missed (0.4-5.2% of points have no correct candidate); see test `test_midpoint_index_can_miss_a_long_arc_known_limitation` |
| **(original)** Label = arc is on the route (set membership) | works without time alignment of GPS to route | align each point to the route with a window or map-matching of the truth | lenient metric (see 06) |
| **(original)** Local flat projection per trip, 111,139 m per degree of latitude, longitude scaled by cos(mean latitude) | the dataset spans many countries; a fixed UTM zone would be wrong; accuracy is fine at trip scale | UTM per trip; `pyproj` | fails near the poles and for trips that span a huge area; neither occurs here |

## Engineering (this pass)

| Decision | Why | Alternatives | Trade-off |
|---|---|---|---|
| Keep `results/test_features.csv` (17.5 MB) and the model pickles in git | the raw data is not available, so these cannot be regenerated; the README results and the API depend on them; they make `make reproduce-small` possible | Git LFS; delete and document | repo clone is ~63 MB; no history rewrite was done |
| Do not change the label or the metric definitions | changing them invalidates every number and needs the raw data to retrain | fix to a time-aligned label | the weakness is documented instead |
| One config module `pathsnap_config.py`, scripts stay runnable as `python path/to/script.py` | fewer moving parts than packaging the project; keeps authors' file layout | turn into an installable package with `pyproject` build backend | still uses `sys.path.insert` in scripts; fine for a course project |
| `/predict` keeps its response shape; `macro_f1`, `precision`, `recall` keep their names although they are set-overlap scores | the Streamlit UI and saved JSON depend on them | rename | documented in code and docs instead |
| API continuity is now the **strict directed** rule; the old rule is returned as `route_continuity_undirected` | the README's 99.0% uses the strict rule; two definitions under one name is a trap | silently keep the loose one | the saved evaluator dry-run numbers used the loose rule |
| Model files verified by SHA-256 manifest before `joblib.load`, loaded once and cached | pickles can run code; the API reloaded the model on every request | `skops` or ONNX export (no code execution); signed artefacts | the manifest only detects change, it does not make an untrusted pickle safe. Anyone who can edit both the model and the manifest in git can defeat it |
| Errors: 422 bad id / 404 unknown / 503 server not ready / generic 500 | clients can tell their mistakes from the server's; no file paths in responses | return `str(exc)` as before | debugging needs the server log |
| CORS credentials off, origins configurable | the API has no cookies; reflecting any origin with credentials is a classic mistake | remove CORS | default origin is still `*` so the LAN demo works |
| Strict `trip_id` pattern `^[0-9]{8}$` | the id is joined to a file path | resolve and check the real path | the course ids are 8 digits; another dataset would need a config change |
| Demo viewer is canvas + JSON in one HTML file, no tiles | works offline and in a screenshot; no CDN; nothing to break | Leaflet + OSM tiles | no street names or satellite background |
| Synthetic toy dataset for tests and `make api` | the real data is not redistributable here; tests need roads you can compute by hand | mocks only | synthetic trips are easy (committed model gets ~95% on them); never quote those numbers |
| Dockerfile uses the lock file, runs as non-root, mounts data read-only | reproducible and least-privilege | `python:3.13` full image | **never executed by the author** (no Docker daemon) |

## Known limitations you should be ready to state

* Metric leniency and direction errors (above and in [06](06-methodology-audit.md)).
* Only 10 development trips, one dataset; no test of other cities or sampling rates.
* Latency in the API is dominated by candidate generation in a Python loop (the sample log in `deployment/setup_network.md` shows 889 ms decode and 2,557 ms total for a 2,503-point trip; the README quotes about 0.9 s per trip). No benchmark was added in this pass.
* No authentication: the API is meant for a trusted LAN demo, not the internet. Do not expose it publicly.
* The Streamlit UI uses `st.components.v1.html`, which Streamlit has marked deprecated; it works with the pinned Streamlit 1.67.0 but is the first thing to change when upgrading.
* `st` UI, `eda.py`, calibration and report-building scripts need the raw dataset and have no automated tests beyond import checks and the training smoke tests.
* The `.joblib` files were produced with the pinned scikit-learn (1.9.1); a different version may refuse to load them or give different numbers. That is another reason for the lock file.
