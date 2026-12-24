<picture>
  <source media="(max-width: 640px)" srcset="docs/assets/banner-phone.svg">
  <img src="docs/assets/banner.svg" width="100%" alt="PathSnap: turns noisy GPS points into the road route a vehicle actually drove">
</picture>

<p align="center">
<br>
<b>Team project</b> · UE24CS352A Machine Learning Hackathon, PES University &nbsp;·&nbsp; <b>My part:</b> ML architecture, model comparison and tuning, and the HMM and Viterbi decoder &nbsp;·&nbsp; <a href="report/PathSnap_Technical_Report.pdf">Technical report</a> &nbsp;·&nbsp; <a href="docs/GUIDE.md">Technical guide</a>
</p>

## Watch the walkthrough

https://github.com/user-attachments/assets/fcf4fbb5-e90e-432f-b909-c3a4f0bc7c06

<sub>About 60 seconds: the problem, the approach, how it fits together, then the saved result plots from our evaluation. The 99.0% route continuity only shows the route is connected, not that it is right.</sub>

## What it does

A phone logs a GPS point every second, and the points wobble. PathSnap works out which roads the vehicle really drove. Give it a trip's GPS track and the road map, and it returns a connected route, scored against the true route when one is available.

<table>
  <tr>
    <td width="33%" valign="top"><h3>Scores each road</h3>For every GPS point, a classifier rates the 10 nearest road segments on 12 distance, heading and speed features.</td>
    <td width="33%" valign="top"><h3>Decodes the whole trip</h3>An HMM with Viterbi decoding picks the most likely sequence of roads, instead of judging points one by one.</td>
    <td width="33%" valign="top"><h3>Repairs gaps</h3>Where two chosen roads do not connect, real shortest-path segments bridge the gap.</td>
  </tr>
</table>

## How it works

<picture>
  <source media="(max-width: 640px)" srcset="docs/assets/flow-phone.svg">
  <img src="docs/assets/flow.svg" width="100%" alt="GPS points, 10 nearest candidate arcs, a 12-feature classifier, HMM with Viterbi decoding, then connectivity repair">
</picture>

It runs as two machines: a FastAPI model server on one laptop and a Streamlit and Folium interface on the other. The server scores every prediction against the reference route, so the interface never holds the answers.

## Results

Ten student-test trips, held out from training, scored two ways. Pointwise accuracy is the share of GPS points matched to a road on the true route. Route continuity only says the path is connected, not that it is right.

| Stage | Pointwise accuracy | Route continuity |
|---|:-:|:-:|
| Classifier alone | 86.3% | 76.8% |
| + HMM and Viterbi | **88.9%** | 90.4% |
| + connectivity repair | **88.9%** | **99.0%** |

I compared five model families under trip-grouped cross-validation. HistGradientBoosting was within 0.04 macro F1 of the best and trained about 19 times faster than the neural network, which made a 30-trial Optuna search practical. The tuning gain was small, and I report it as small.

The main remaining error is direction. The two sides of a street are almost identical segments, so the decoder sometimes picks the wrong one and the path stays connected while accuracy drops. Accuracy also varies a lot between trips (62.4% to 95.2% on a separate dry run), so read the mean with that spread.

## Kept honest

- Training used 80 trips. The ten student-test trips above were held out from training but did guide the HMM settings, so they are a development result. A separate ten evaluator trips were kept for final evaluation only, and a dry run on them scored 86.3% accuracy and 99.1% continuity
- All validation is grouped by trip, so no trip leaks between folds
- Every prediction is computed when you ask for it, not looked up

## Try it

The course dataset (`Student folder/`) is not in git. Place it at the repository root, or point `PATHSNAP_DATA_DIR` at it.

```bash
git clone https://github.com/Saatwik-V/PathSnap-MapMatching.git
cd PathSnap-MapMatching
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt

uvicorn api.main:app --host 0.0.0.0 --port 8000    # model server
streamlit run ui/app.py                            # interface, on the second machine
```

Reproducing every table, the API reference and the network setup are in the [technical guide](docs/GUIDE.md). The numbers all come from `results/`.

<details>
<summary><b>The team</b></summary>

<br>

| Member | Role |
|---|---|
| Saatwik | ML architecture, model comparison and tuning, HMM and Viterbi decoder |
| Uttam | Streamlit evaluator interface and Folium visualisation |
| Vikas Jadar | Dataset audit, candidate generation, feature pipeline and EDA |
| Vikas Aihole | FastAPI backend, two-laptop deployment and report coordination |

</details>
