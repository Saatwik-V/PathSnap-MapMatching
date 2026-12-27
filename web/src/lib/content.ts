/** Fixed wording used in more than one place. */

export const REPO_URL = 'https://github.com/Saatwik-V/PathSnap-MapMatching';
export const DOCS_URL = `${REPO_URL}/tree/main/docs`;

export const REPLAY_LABEL = 'Precomputed replay of saved results, not live inference.';
/** The two limits that belong next to the accuracy numbers, in one short note. */
export const SCORE_CAVEAT = 'Right means the chosen road is anywhere on the true route. The ten trips also guided the HMM settings.';

export const OSM_CREDIT = '\u00a9 OpenStreetMap contributors';
export const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';

/**
 * Credit for the trip data. web/api/data/ATTRIBUTION.md records the basis (the origin is inferred by the author, not
 * confirmed by course staff) and what was changed. Keep this line and that file in step.
 */
export const DATA_ATTRIBUTION_LINE =
  'Trip data is adapted from the map-matching dataset of Kubi\u010dka et al. (Zenodo, DOI 10.5281/zenodo.57731), as given out in the UE24CS352A course hackathon. GPS points and road arcs are subsampled here. Shared under CC BY-SA 4.0.';
export const DATA_LICENCE_URL = 'https://creativecommons.org/licenses/by-sa/4.0/';
export const DATA_DOI_URL = 'https://doi.org/10.5281/zenodo.57731';

export const DIRECTION_ERROR_SENTENCE =
  'A direction error means PathSnap found the right street but chose the opposite carriageway, so the route stays connected while the car appears to drive the wrong way.';

export const CAVEAT_DEV =
  'This is a development result on 10 held-out trips. They were held out from training, but they also guided the choice of the HMM settings, so it is not a blind test.';
export const CAVEAT_CONNECTED = 'Connected is not correct: continuity counts joined-up roads, not whether the route is right.';
export const CAVEAT_LENIENT = 'Accuracy is lenient: a point counts as right when its road is anywhere on the true route, whatever the timing.';

/** The one line the landing opens with, and the labels the story and the guide share. */
export const HEADLINE = 'GPS wanders. PathSnap finds the road.';
export const STORY_BUTTON = 'Watch the 45-second story';
export const GHOST_NOTE = 'This trip has no saved route for this stage. The final route is shown faded.';
