# Data attribution

**Status: inferred by the author, not confirmed by course staff.** The author (Saatwik V) says the course gave the whole
class one hackathon problem statement and the dataset folder, with no readme or licence file and no stated restrictions.
This file records what that rests on, so nobody has to guess.

## Source

The trip data (GPS tracks, road networks, reference routes) appears to come from the public map-matching dataset:

> Kubicka, M., Cela, A., Moulin, P., Mounier, H., Niculescu, S. I. *Dataset for testing and training map-matching
> methods.* Zenodo, 2016. DOI 10.5281/zenodo.57731. Licence: **Creative Commons Attribution-ShareAlike 4.0
> International (CC BY-SA 4.0)**. Related paper: Kubicka, Cela, Moulin, Mounier, Niculescu, *Dataset for testing and
> training of map-matching algorithms*, IEEE Intelligent Vehicles Symposium 2015, pp. 1088-1093.

Basis for this inference (none of it is proof):

* Each course trip folder holds four files per trip: `.track`, `.nodes`, `.arcs` and `.route` (checked on trip 00000002).
* The data spans many countries, which matches a world-wide dataset.
* The Zenodo record exists, is open, and carries the licence above (read on the record page on 2026-12-27). The file
  list inside its zip could not be inspected from here, so the match of file names to the zip was not checked.
* The author and a teammate both received the same material in the same course hackathon.

If the course staff say the data came from somewhere else, or may not be redistributed, remove `web/api/data/trips/`
from the public deployment and correct this file.

## What was changed (CC BY-SA asks for this to be stated)

The files in this folder are **adapted** from the original data and from this project's own saved results:

* GPS points are a subsample (every n-th point, n from 1 to 7).
* Road-network arcs are clipped to the route's bounding box plus a margin, and for 8 of the 10 test trips and the training
  trip they are a random sample capped at 4000 arcs (`network.sampled`).
* Coordinates are rounded to 6 decimals and stored in a column format.
* The predicted route and all metrics are this project's own output, not part of the original dataset.
* `story/*.json` holds per-stage results of a re-run of this project's pipeline (nearest road, classifier, HMM, repair) on all ten student-test trips. The
  re-run read the original course files (`.track`, `.nodes`, `.arcs`, `.route`), which are **not** published; the story files contain this project's own
  results, road-network nodes (coordinates rounded to 6 decimals) of the arcs on the routes and the candidate arcs, and the sha256 of the four course
  files per trip (so a maintainer can confirm they hold the same input). Derived from the files above and this project's own results.

## Licence of these files

Under the share-alike term, the data files in `web/api/data/` (the `trips/` and `story/` folders, `index.json` and `summary.json`)
are offered under **CC BY-SA 4.0**, with credit to the authors above. The project's code stays under the MIT licence
(`LICENSE`).

## Map tiles

The viewer draws OpenStreetMap raster tiles. Their credit, "(c) OpenStreetMap contributors", is shown on the map. That
requirement is separate from the dataset.
