# 05 - Interview guide

**Be exact about who did what.** PathSnap is a 4-person course hackathon project (UE24CS352A, PES University). Your part: **ML architecture, model comparison and tuning, and the HMM + Viterbi decoder**.
Others: Vikas Jadar (dataset audit, candidate generation, features, EDA), Vikas Aihole (FastAPI backend, deployment, report), Uttam (Streamlit UI, Folium maps).
A later hardening pass (tests, CI, config, API validation, model integrity check, demo viewer, docs) was done with an AI coding agent and reviewed by you. Say so plainly if asked; it is a strength if you can explain every piece, which is what these documents are for.

## 60-second version

"PathSnap turns noisy GPS tracks into the road route a vehicle drove. For each GPS point a classifier scores the 10 nearest road segments using 12 distance, heading and speed features. Then an HMM with Viterbi decoding picks the most likely sequence of roads for the whole trip, and a repair step bridges gaps with real shortest paths. I designed the model comparison (five families, trip-grouped cross-validation), the Optuna tuning, and the decoder. On ten held-out student-test trips, pointwise accuracy went from 86.3% for the classifier alone to 88.9% with the HMM, and route continuity from 76.8% to 99.0%. Accuracy here is lenient, continuity only means connected, and the main remaining error is picking the opposite-direction twin of a street."

## 5-minute version (outline)

1. **Problem and data** (30 s): 1 Hz GPS, per-trip road graph (nodes and one-way arcs), 80 training trips from many countries, 10 student-test, 10 evaluator.
2. **Candidates and features** (45 s): KD-tree over arc midpoints, K=10; 12 features; label "arc is on the true route".
3. **Model study** (60 s): five families, `GroupKFold` by trip so no trip is on both sides; all within ~0.04 F1; chose HistGradientBoosting for speed (19x faster than the MLP); Optuna 30 trials gave a small gain, which I report as small.
4. **HMM + Viterbi** (75 s): hidden state = candidate arc; emission = classifier probability times a Gaussian in distance (sigma 25 m); transition = how close the driven graph distance is to the straight-line GPS distance (beta 50 m); dynamic programming in log space; then gap repair.
5. **Results and honesty** (60 s): the table; the HMM improved accuracy on 10/10 trips (+2.5 points); continuity 99% is by construction; direction errors; only 10 trips, settings tuned on them; per-trip range 76% to 97%.
6. **Engineering** (30 s): API serving the same pipeline; tests; checksum-verified model loading; reproducible with `make`.

## Likely questions, with answers in simple words

**Project and role**

1. *What did you personally do?* The model comparison and tuning, the HMM and Viterbi decoder (in the repo it lives in `hmm_viterbi/viterbi.py` together with the gap-repair step) and the sigma/beta tuning. Check `git log -- hmm_viterbi` so you can say exactly which parts you wrote. Teammates built the data pipeline, API and UI. A later cleanup (tests, CI, security fixes, docs) was done with an AI agent that I reviewed.
2. *Why is this a hard problem?* GPS error is tens of metres, roads are dense, two directions of one street are two almost-identical arcs, and each trip has its own graph with up to 300k arcs.
3. *What is the input and output exactly?* Input: `.track` (lon, lat, time), `.nodes`, `.arcs`. Output: a list of arc ids forming a connected route. `.route` is the hidden ground truth used only for scoring.

**Modelling**

4. *Why a classifier plus an HMM instead of just the classifier?* The classifier judges each point alone, so its picks jump between roads (76.8% continuity). The HMM adds "consecutive points must be on connected roads", which is information the classifier cannot see. Accuracy rose 86.3% -> 88.9%.
5. *Explain Viterbi.* For each time step and each candidate arc, keep the best score of any path ending there, using the best predecessor. Scores are products of emission and transition probabilities; I add logs to avoid underflow. At the end, trace back from the best final arc. Cost is T x K x K, here K = 10.
6. *What are the emission and transition probabilities?* Emission = classifier probability x exp(-d^2 / (2 sigma^2)). Transition = exp(-|graph distance - straight-line distance| / beta), floored at 1e-6 when no path exists within 400 m.
7. *How did you choose sigma and beta?* A 4 x 5 grid on the ten student-test trips, ranking by mean accuracy then continuity (`results/hmm_param_sweep.csv`). Caveat: that is the same set I report on, so it is a development result. The grid is flat near the top (several cells within 0.3 points).
8. *Why these five models?* One from each family: linear (logistic regression), instance-based (k-NN), bagging (random forest), boosting (HistGB), neural network (MLP). The course required five different families.
9. *Why HistGradientBoosting if the MLP scored higher?* MLP CV macro F1 was 0.7952 vs 0.7908, a 0.004 difference that is within noise, and the MLP trained about 19x slower, which made a 30-trial Bayesian search impractical. I would say it was a cost decision.
10. *Did tuning help?* Slightly: CV macro F1 0.7908 -> 0.7970, student-test Top-1 84.88% -> 84.99%, log loss slightly worse. I report it as a small gain.
11. *What is Optuna's TPE?* A Bayesian optimiser: it models which hyperparameter regions gave good scores and samples more from them. Seeded with 42 so it is repeatable.
12. *What features matter and why 12?* Distance to the road, position along it, heading error and its cosine (direction), arc length, distances to the arc ends, speed, time gap, candidate rank, and derived terms (heading cosine, endpoint-distance difference, traversal time). Heading and speed are what separate a road from its reverse twin, but the classifier still gets it wrong sometimes.
13. *What is calibration and why did you try it?* The HMM multiplies classifier probabilities, so over- or under-confident outputs distort decoding. Isotonic calibration improved log loss (0.4719 -> 0.4539) but not accuracy and made the model ~60x larger, so I did not adopt it.

**Evaluation and leakage**

14. *How do you prevent leakage?* All cross-validation is grouped by trip (points of one trip are highly correlated). A guard in `model_training/splits.py` raises if a trip appears in both folds, and a test breaks the splitter to prove the guard works. Features are computed per trip with no cross-trip normalisation.
15. *Is 88.9% trustworthy?* It is a development number on 10 trips: (a) sigma and beta were chosen on them, (b) the bootstrap interval for the mean is about 85% to 92%, (c) accuracy counts a prediction as right if the arc is anywhere on the true route, which is lenient.
16. *What is the difference between accuracy and continuity?* Accuracy: is the predicted arc on the true route. Continuity: do consecutive predicted arcs connect. A route can be 100% connected and completely wrong, so I never present continuity as correctness.
17. *Why is continuity 99% if the HMM alone gives 90.4%?* The repair step splices real shortest-path arcs into gaps, which raises connectedness by construction. It does not change the per-point answer. 64 of ~1,700 gaps stay unrepaired (beyond 400 m).
18. *What is the main error?* Direction. Pooled over the student-test trips about 40% of wrong points are on the opposite-direction twin of a route arc (73% on trip 00000007). Ignoring direction, trip 00000007's accuracy goes from 93.9% to 98.4%.
19. *What would a stricter evaluation look like?* Align each GPS point to the true route position (so timing counts), compare arc sequences with an edit-distance style metric, and report per-trip results with confidence intervals on a larger held-out set.
20. *Was the evaluator set used for tuning?* No tuning code touches it. But I did look at its scores and error analysis in a dry run, so I describe it as "looked at", not blind.

**Engineering**

21. *How do you know the code works?* An automated suite (see the latest count in `docs/results/test-run.txt`): hand-computed toy roads for geometry and features, Viterbi compared against brute-force enumeration, API tests, and end-to-end runs. I also deliberately broke the code 18 different ways and the tests caught all 18 (`docs/results/sanity-breaks.txt`).
22. *What would break if someone changed the label or the features?* Every saved model and number. That is why the label (set membership) was documented rather than changed.
23. *What security issues did you find in the API?* Unvalidated trip id joined into a file path, 500 errors that echoed server details, CORS reflecting any origin with credentials, and pickle models loaded without an integrity check. Fixed with an 8-digit pattern, generic errors, no credentials, and a SHA-256 manifest. The API still has no authentication; it is for a trusted LAN.
24. *What is the risk with joblib models?* joblib files are pickles; loading one can run arbitrary code. The manifest detects modification but does not make an untrusted file safe.
25. *How do you keep secrets out of git?* There are none in this project; `.gitignore` covers `.env*` and keys, a grep-based scanner runs in CI, and code reads configuration from environment variables only.
26. *How would you scale this?* Candidate generation is a Python loop per point (the slowest part): vectorise it or move to a spatial index with exact segment distances. Cache road graphs per region instead of per trip, batch trips, and serve the model once per process (already done).
27. *What did the tests find?* The API's continuity metric accepted driving a street then its opposite twin (100% vs 50% strict), candidate generation crashed on road graphs with fewer than 10 arcs, and one planned test (projection clamping) was initially too weak to detect its mutation.

**Hard questions**

28. *If you had more time?* (a) Time-aligned labels and metric; (b) a heading- and speed-aware transition term or a state that includes direction; (c) an exact segment index for candidates; (d) validate on more trips and report intervals; (e) replace pickle with a safe format.
29. *What would you do differently?* Keep a hold-out of trips for the (sigma, beta) choice from day one, and log the command and commit for every saved result file.
30. *Why not a neural sequence model?* With ten development trips and a hackathon time box the HMM was interpretable, cheap and gives a guaranteed structure (graph distance). It is also easier to explain failures.
31. *Does it generalise to other cities?* Training trips came from many countries, which helps, but the student-test regions are not documented, and I only validated on this dataset.
32. *Is the demo map real?* Yes: the geometry is taken from the Folium maps the authors generated from real student-test trips, the numbers from the saved CSVs. The screenshot shows trip 00000007.

## Glossary

* **Map matching**: snapping noisy GPS to the road network.
* **Arc / node**: one-way road segment / junction. A two-way street is two arcs.
* **Candidate**: one of the K nearest arcs to a GPS point.
* **HMM**: a model with hidden states (true arc) and observations (GPS), with emission and transition probabilities.
* **Viterbi**: dynamic programming that finds the single most probable hidden-state sequence.
* **Emission / transition**: how well a state explains the observation / how plausible a move between states is.
* **GroupKFold**: cross-validation that keeps all rows of a group (here a trip) in the same fold.
* **Leakage**: information from validation/test data influencing training or choices.
* **Macro F1**: F1 averaged over classes. **Log loss**: penalty for confident wrong probabilities.
* **Calibration**: making predicted probabilities match observed frequencies.
* **Optuna / TPE**: Bayesian hyperparameter search / the sampler it uses.
* **Continuity**: share of consecutive predicted arcs that connect (strict directed rule here).
* **Pickle**: Python serialisation format that can execute code on load.
* **Bootstrap interval**: uncertainty range from resampling trips with replacement.
