# Data attribution

**Status: TO CONFIRM.** The data source and its licence are not established by this repository. Do not publish a
source name or licence on the live site until they are confirmed.

## What this repository's own documents say

* The GPS tracks, road networks and reference routes come from the **UE24CS352A Machine Learning Hackathon course
  dataset** at PES University (`README.md`: "The dataset is course material from UE24CS352A.").
* The course dataset "keeps its own terms" (`README.md`, Licence section) and is not part of the repository.
* `docs/00-gap-analysis.md` (G4) states that the dataset's public source is **not known** to the project author.
* The repository's MIT licence (`LICENSE`) covers the code. It does not say anything about the dataset.
* `results/data_quality_notes.md` describes the file formats (`.track`, `.nodes`, `.arcs`, `.route`) and the geographic
  spread (many countries) but names no origin or licence.

## What this data is, and is not

The files in this folder are derived from the committed Folium map exports in `results/maps/` and the result CSVs in
`results/`. They contain GPS points (a subsample), road-network arcs (a clipped, possibly sampled subset), the
reference route and PathSnap's predicted route for 10 student-test trips and 1 training trip. No other data is included.
Nothing was copied from any other project or website.

## To do before publishing

1. Ask the course staff (or check the original course handout) where the dataset comes from and under what licence
   it may be redistributed. The road networks and tracks may originate from a third-party public dataset with its own
   attribution or share-alike terms.
2. Once confirmed, replace this section with the exact citation and licence text, and add the same credit to the site footer.
3. If redistribution is not permitted, the trip files in this folder must be removed from the public deployment.

## Map tiles

The replay viewer draws its own geometry. If a frontend adds tiles from OpenStreetMap or another provider, that provider's
attribution must be shown (OpenStreetMap: "(c) OpenStreetMap contributors"). That requirement is separate from the dataset.
