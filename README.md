<picture>
  <source media="(max-width: 640px)" srcset="docs/assets/banner-phone.svg">
  <img src="docs/assets/banner.svg" width="100%" alt="PathSnap: turns noisy GPS points into the road route a vehicle actually drove">
</picture>

<p align="center">
<br>
<b>UE24CS352A Machine Learning Hackathon, PES University</b> &nbsp;·&nbsp; <b>MIT licence</b> &nbsp;·&nbsp; <a href="report/PathSnap_Technical_Report.pdf">Technical report</a> &nbsp;·&nbsp; <a href="docs/GUIDE.md">Technical guide</a> &nbsp;·&nbsp; <a href="docs/README.md">Docs index</a>
</p>

## Watch the walkthrough

https://github.com/user-attachments/assets/6db8f312-d904-4937-8ba6-8fdd05771aeb

<sub>About 63 seconds, no sound: the problem, the approach, how it fits together, then the live replay and results from 10 held-out trips. The replay screens in this video are from before the redesign; the recording below shows the current page. Point accuracy is lenient (the road only has to be somewhere on the true route), the 99.0% route continuity only shows the route is connected, and about 40% of the wrong points are the opposite-direction twin of the right road.</sub>

### The front page, section by section

https://github.com/user-attachments/assets/3bed2712-80b7-4f62-b5cf-3ee42195f341

<sub>About 41 seconds, no sound, a screen recording of the page running locally on the saved results: the readings of one real stretch arriving, the roads close to a dot, the classifier's wrong picks one by one, the HMM, the repair, then the scores of all ten trips and a jump into another trip. The Map view is not in this recording; it needs map tiles from the internet.</sub>

## What it does

A phone logs a GPS point every second, and the points wobble. PathSnap works out which roads the vehicle really drove. Give it a trip's GPS track and the road map, and it returns a connected route, scored against the true route when one is available.

<table>
  <tr>
    <td width="33%" valign="top"><h3>Scores each road</h3>For every GPS point, a classifier rates the 10 nearest road segments on 12 distance, heading and speed features.</td>
    <td width="33%" valign="top"><h3>Decodes the whole trip</h3>An HMM with Viterbi decoding picks the most likely sequence of roads, instead of judging points one by one.</td>
    <td width="33%" valign="top"><h3>Repairs gaps</h3>Where two chosen roads do not connect, real shortest-path segments bridge the gap.</td>
  </tr>
</table>

## See one real trip

<a href="docs/demo/pathsnap_demo_trip_00000007.html"><img src="docs/demo/pathsnap_demo_trip_00000007.png" width="100%" alt="PathSnap demo viewer: real student-test trip 00000007 zoomed on a stretch where the snapped route alternates between a road and its opposite-direction twin, with raw GPS points beside it and score cards on the right"></a>

<sub>The offline viewer (`docs/demo/pathsnap_demo_trip_00000007.html`, one file, no internet) for a real student-test trip, zoomed on a cluster of mistakes: the GPS dots sit beside the road, and the route alternates between the right street (orange) and its opposite-direction twin (magenta). Geometry is from the authors' committed Folium export (`results/maps/`), numbers from `results/*.csv`. Rebuild with `make demo-map`.</sub>

## How it works

<picture>
  <source media="(max-width: 640px)" srcset="docs/assets/flow-phone.svg">
  <img src="docs/assets/flow.svg" width="100%" alt="GPS points, 10 nearest candidate arcs, a 12-feature classifier, HMM with Viterbi decoding, then connectivity repair">
</picture>

It runs as two machines: a FastAPI model server on one laptop and a Streamlit and Folium interface on the other. The server scores every prediction against the reference route, so the interface never holds the answers. Details and diagrams: [docs/01-overview-and-architecture.md](docs/01-overview-and-architecture.md).

## Results

Ten student-test trips, held out from training, scored two ways. Pointwise accuracy is the share of GPS points matched to a road on the true route. Route continuity only says the path is connected, not that it is right.

| Stage | Pointwise accuracy | Route continuity |
|---|:-:|:-:|
| Classifier alone | 86.3% | 76.8% |
| + HMM and Viterbi | **88.9%** | 90.4% |
| + connectivity repair | **88.9%** | **99.0%** |

I compared five model families under trip-grouped cross-validation. HistGradientBoosting was within 0.04 macro F1 of the best and trained about 19 times faster than the neural network, which made a 30-trial Optuna search practical. The tuning gain was small, and I report it as small.

The HMM improved accuracy on **10 of 10** trips (+2.5 points on average, bootstrap interval +1.7 to +3.4). With only ten trips the mean accuracy itself is uncertain: its 95% interval is 85% to 92%, and single trips range from 76% to 97%. Every number in this table is recomputed from the saved result files by `make verify-numbers` ([docs/results/headline-numbers.md](docs/results/headline-numbers.md)); the classifier part is re-derived from the committed model and features by `make reproduce-small`. The HMM and repair numbers were also re-run from the original course files for all ten trips and reproduced exactly (a maintainer step, because the files are not in the repository; the per-fix results are published in `web/api/data/story/`, see [docs/11](docs/11-story-data-feasibility.md)).

Direction is a large share of the remaining error. The two sides of a street are almost identical segments, so the decoder sometimes picks the wrong one and the path stays connected while accuracy drops. Pooled over the ten trips, about 40% of the wrong points are on the opposite-direction twin of a route arc (960 of 2,393 after the HMM). For the classifier alone it is about 26% (738 of 2,875): the HMM removes scattered mistakes more than wrong-direction ones.

## Kept honest

- Training used 80 trips. The ten student-test trips above were held out from training but did guide the HMM settings, so they are a development result. A separate ten evaluator trips were kept for final evaluation, but I looked at their scores and errors in a dry run, so they are not a blind test. That dry run gave 86.3% accuracy. Its continuity figure used an older, looser definition (consecutive arcs that share any node), so it is left out of the headline numbers: it cannot be compared with the strict 99.0% above, and the evaluator data is not in the repository to re-measure it
- "Accuracy" counts a prediction as right when its road is anywhere on the true route. It does not check timing, so it is a lenient proxy ([audit](docs/06-methodology-audit.md))
- All validation is grouped by trip, so no trip leaks between folds, and a guard in the code raises if that ever stops being true
- Every prediction is computed when you ask for it, not looked up

## Live demo

**Live demo: <https://pathsnap-replay.vercel.app>** (Vercel free tier: a static page plus one small Python function).

<img src="docs/assets/live-story.png" width="100%" alt="The front page, section three: the classifier's wrong picks on a real stretch of trip 76, with a ringed wrong pick, buttons to step through them and a switch between classifier, HMM and repair">

<sub>The front page is six screens, one at a time, with a tab row and Back and Next. It tells the method on one real stretch of one trip (any of the ten can be picked), then shows every trip's figures. Swipe, sideways touchpad scroll, the arrow keys and the browser's Back move between screens; sideways input was tested with synthetic events, not on a real touchpad.</sub>

<table>
  <tr>
    <td width="50%"><img src="docs/assets/live-replay.png" alt="The map page: trip 7 with its GPS readings and matched route, the four pipeline stages and a scoreboard"></td>
    <td width="50%"><img src="docs/assets/live-compare.png" alt="The compare view: accuracy and continuity for each pipeline stage"></td>
  </tr>
  <tr>
    <td align="center"><sub>Replay a trip on the map</sub></td>
    <td align="center"><sub>Compare the stages</sub></td>
  </tr>
</table>

An interactive replay of the saved results for the 10 student-test trips and 1 training trip: noisy GPS points, the true route and the route PathSnap matched, with the opposite-direction errors marked. It replays results the real pipeline produced earlier. It cannot match a new trip, because the course dataset is not published. How it is built, and what it can and cannot show: [docs/09-frontend.md](docs/09-frontend.md) and [docs/08-live-demo-architecture.md](docs/08-live-demo-architecture.md).

## Try it

The course dataset (`Student folder/`) is not in git (see [docs/03-build-run-test.md](docs/03-build-run-test.md) for the layout). Everything below runs without it, using the committed results and a small synthetic road network.

```bash
git clone https://github.com/Saatwik-V/PathSnap-MapMatching.git
cd PathSnap-MapMatching
make setup              # .venv + exact pinned dependencies (Python 3.12+)
make check              # ruff, mypy, secret scan, tests
make reproduce-small    # re-derive the committed classifier numbers (about 20 s)
make api                # API on synthetic trips at http://127.0.0.1:8000/docs
make demo-map           # rebuild the offline trip viewer
```

With the real dataset: put `Student folder/` in the repository root (or `export PATHSNAP_DATA_DIR=...`), run `uvicorn api.main:app --host 0.0.0.0 --port 8000`, then `streamlit run ui/app.py` on the second machine. `make help` lists every target.

## Tests and checks

`make test` runs **136 tests, all passing** (about 100 s on my machine, [recorded run](docs/results/test-run.txt)). Measured line coverage of the measured packages is **68%** overall: 93% `api/main.py`, 95% `api/utils.py`, 88% `hmm_viterbi/viterbi.py`, 100% `model_io.py` and `model_training/splits.py`, 81% `feature_engineering`, 77% `data_processing/candidate_gen.py`; **0%** for `data_processing/eda.py` and `model_training/calibrate_model.py`, which need the raw dataset, and for the three small tooling scripts (sanity-break runner, screenshot, checksum updater).

The tests use hand-computed toy roads (geometry, features, Viterbi checked against brute-force enumeration), the API through FastAPI's `TestClient` (valid, malformed, empty, too-long input), and end-to-end runs on synthetic trips. To check that the tests really bite, `scripts/sanity_break.py` breaks the code in 18 ways and confirms the suite fails each time ([docs/results/sanity-breaks.txt](docs/results/sanity-breaks.txt)). CI (`.github/workflows/ci.yml`) runs the secret scan, ruff, mypy, pytest with coverage and the reproduction. I could not run GitHub Actions or Docker in my environment; the workflow commands and Docker files were checked locally and statically.

## Limitations

- One dataset, ten development trips, no test on other cities or sampling rates
- Lenient accuracy metric; opposite-direction errors are 40.1% of the wrong points that remain after the HMM
- Candidates come from a KD-tree over arc midpoints, which can miss a very long road (0.4% to 5.2% of points have no correct candidate among the 10)
- The API has no authentication and is meant for a trusted network; models are pickle files guarded by a checksum, not made safe by it
- The Dockerfile has never been built by the author

More in [docs/04-design-decisions.md](docs/04-design-decisions.md) and [docs/06-methodology-audit.md](docs/06-methodology-audit.md).

## Project structure

```
api/                          FastAPI server (main.py endpoints, utils.py data loading and server-side scoring)
data_processing/              candidate generation (KD-tree), EDA
feature_engineering/          the 12 features
model_training/               five-model benchmark, calibration experiment, trip-grouped split guard
hyperparameter_optimisation/  Optuna search
hmm_viterbi/                  HMM, Viterbi, gap repair, sigma/beta sweep
model_evaluation/, visualisations/, ui/, deployment/, report/   diagnostics, maps, Streamlit UI, network guide, technical report
pathsnap_config.py            paths, seed, constants (single source)
model_io.py                   checksum-verified, cached model loading
pathsnap_toy.py               SYNTHETIC road network and trips for tests and demos
scripts/                      reproduce_small, verify_headline_numbers, build_demo_map, check_partition_overlap, secret scan, sanity_break
tests/                        pytest suite and fixtures
docs/                         documentation (start at docs/README.md), demo viewer, machine-generated evidence
results/                      saved CSV/JSON results, trained models and their checksums, maps, plots
Makefile, Dockerfile, docker-compose.yml, .github/workflows/ci.yml, pyproject.toml, requirements*.txt
```

<details>
<summary><b>The team</b></summary>

<br>

| Member | Role |
|---|---|
| Saatwik | ML architecture, model comparison and tuning, HMM and Viterbi decoder |
| Uttam | Streamlit evaluator interface and Folium visualisation |
| Vikas Jadar | Dataset audit, candidate generation, feature pipeline and EDA |
| Vikas Aihole | FastAPI backend, two-laptop deployment and report coordination |

The 2026-12 hardening pass (tests, CI, configuration, API validation, model checksums, demo viewer, documentation) is listed change by change in [docs/02-what-changed.md](docs/02-what-changed.md). The dataset is course material from UE24CS352A.

</details>

## Licence

MIT for the code, see [LICENSE](LICENSE). The course dataset itself is not in this repository. The replay files under `web/api/data/` are adapted from the public map-matching dataset of Kubicka et al. (Zenodo, DOI 10.5281/zenodo.57731, CC BY-SA 4.0) and are shared under the same licence; [ATTRIBUTION.md](web/api/data/ATTRIBUTION.md) records the basis for that and what was changed.
