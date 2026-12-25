# 01 - What PathSnap does and how it is built

## The problem in one paragraph

A phone records a GPS point every second, but each point is wrong by a few metres to a few tens of metres. If you plot the raw points
on a map they wobble across buildings and neighbouring streets. **Map matching** is the job of recovering the *road route* the vehicle
actually drove: "it went along road A, turned onto road B, ...". The input is a noisy track and the road network (a graph: nodes are
junctions, arcs are one-way road pieces). The output is a connected list of arcs.

Two details of the course data matter for everything below:

* A two-way street is **two arcs** (one per direction) lying on top of each other. They look almost identical to a distance-based method.
  Telling them apart needs heading/motion information. This is the biggest source of errors (see [06-methodology-audit.md](06-methodology-audit.md)).
* The road graph is different for every trip (`.nodes`, `.arcs` files), with up to ~300,000 arcs, so everything is computed per trip.

## The approach, as you would explain it to a friend

1. **Shortlist.** For each GPS point, find the 10 nearest road arcs (candidates). A KD-tree makes this fast.
2. **Describe each (point, candidate) pair with 12 numbers** (distance to the road, how far along it, angle between the car's movement and the road,
   speed, ...) and let a **classifier** say "how likely is this the right arc?". We compared five model families; the tuned
   HistGradientBoosting model is what runs.
3. **Look at the whole trip, not one point at a time.** A **Hidden Markov Model (HMM)** treats the true arc at each moment as hidden. Its *emission*
   score says how well an arc explains a GPS point (classifier probability times a Gaussian in the distance). Its *transition* score says how
   plausible it is to go from the previous arc to this one: the driving distance along the roads between them should be about the straight-line
   distance the GPS moved. The **Viterbi algorithm** finds the best-scoring arc sequence with dynamic programming.
4. **Repair.** Even the best sequence can contain a jump between two arcs that are not joined. If a real shortest path (within 400 m) exists, its arcs are
   spliced in. If not, the gap is left and counted. The per-point answer is never changed by this step.

```mermaid
flowchart LR
    A[".track  (GPS)<br>.nodes / .arcs (roads)"] --> B["Candidate generation<br>KD-tree on arc midpoints<br>K = 10 per GPS point"]
    B --> C["12 features per<br>(point, arc) pair"]
    C --> D["Classifier<br>P(arc is on the route)"]
    D --> E["HMM + Viterbi<br>emission x transition<br>best arc sequence"]
    E --> F["Gap repair<br>real shortest-path arcs<br>within 400 m"]
    F --> G["Connected route<br>+ scores vs .route"]
```

## Components and where the code is

| Stage | Code | Notes |
|---|---|---|
| Config, constants, dataset discovery | `pathsnap_config.py` | one place for paths, seed (42), the 12 feature names, sigma/beta, K |
| Candidates + 6 base features + label | `data_processing/candidate_gen.py` | label = arc appears anywhere in the true route |
| 12 features | `feature_engineering/extract_features.py` | adds speed, time gap, heading cosine, ... |
| Five-model study | `model_training/train_5_models.py` | trip-grouped CV via `model_training/splits.py` |
| Bayesian tuning | `hyperparameter_optimisation/tune_optuna.py` | Optuna TPE, 30 trials, seed 42 |
| HMM, Viterbi, repair | `hmm_viterbi/viterbi.py` | the decoder; `tune_hmm_params.py` sweeps sigma and beta |
| Safe model loading | `model_io.py` | SHA-256 manifest check + cache (models are pickles) |
| API | `api/main.py`, `api/utils.py` | FastAPI, runs the same pipeline per request, scores against the hidden `.route` |
| Evaluator UI | `ui/app.py`, `visualisations/folium_map.py` | Streamlit + Folium (second laptop) |
| Offline demo viewer | `scripts/build_demo_map.py` | single HTML file, no internet |
| Synthetic data | `pathsnap_toy.py` | for tests and for running the API without the course data |

## Deployment in the original hackathon setup

```mermaid
flowchart LR
    subgraph L1["Laptop 1 - model server"]
      API["FastAPI api/main.py"] --> PIPE["candidates -> features -> classifier -> HMM -> repair"]
      PIPE --> GT["compare with .route<br>(ground truth never leaves this machine<br>for evaluator trips)"]
    end
    subgraph L2["Laptop 2 - evaluator interface"]
      UI["Streamlit ui/app.py"] --> MAP["Folium map + score cards"]
    end
    UI -- "POST /predict/{trip_id}" --> API
    API -- "metrics + route coordinates" --> UI
```

## One request, step by step

```mermaid
sequenceDiagram
    participant U as Streamlit UI
    participant A as FastAPI
    participant M as model_io (cached, checksum-verified)
    participant P as HMM pipeline
    U->>A: POST /predict/00000007
    A->>A: trip id must be 8 digits (else 422)
    A->>A: find trip folder (else 404)
    A->>M: load model once per process
    A->>P: candidates, 12 features, classifier, Viterbi, repair
    P-->>A: per-point arcs + connected route
    A->>A: strict continuity, accuracy vs .route
    A-->>U: metrics, route coordinates, sampled GPS (reference route only for student_test trips)
```

## The three numbers people quote, defined precisely

| Name | Exact definition in the code | What it does NOT tell you |
|---|---|---|
| Pointwise accuracy ("Top-1") | share of GPS points whose predicted arc is **any** arc of the true route | that the arc is used at the right moment, or that the direction is right if the twin is also in the route |
| Route continuity | share of consecutive predicted arcs where `end node of a == start node of b` (strict, directed) | that the route is the true one: a connected wrong route scores 100% |
| `macro_f1` in the API | F1 between the **set** of predicted arcs and the **set** of true arcs | it is not the classifier's macro F1 from the training tables |

## What is deliberately simple (and why)

* Distances are computed in a local flat projection (metres) centred on each trip, because the dataset spans many countries. See [04-design-decisions.md](04-design-decisions.md).
* The HMM transition uses only graph distance versus straight-line distance. There is no explicit "no U-turn" or speed-limit term, which is one reason the opposite-direction twin sometimes wins.
