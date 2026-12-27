/** Fixed wording used in more than one place. */

export const REPO_URL = 'https://github.com/Saatwik-V/PathSnap-MapMatching';
export const DOCS_URL = `${REPO_URL}/tree/main/docs`;

export const REPLAY_LABEL = 'Replay of saved results. Live matching needs the course dataset, which is not published.';

export const OSM_CREDIT = '\u00a9 OpenStreetMap contributors';
export const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';

/**
 * TODO(attribution): web/api/data/ATTRIBUTION.md is marked "Status: TO CONFIRM". Until the course staff confirm the
 * dataset's origin and licence, the site names no external dataset and asserts no licence. Replace this neutral line
 * with the confirmed citation (and update docs/09-frontend.md) once ATTRIBUTION.md is settled.
 */
export const DATA_ATTRIBUTION_LINE = 'Trip data comes from the course dataset used for this project; see the repository for terms.';

export const DIRECTION_ERROR_SENTENCE =
  'A direction error means PathSnap found the right street but chose the opposite carriageway, so the route stays connected while the car appears to drive the wrong way.';

export const CAVEAT_DEV =
  'This is a development result on 10 held-out trips. They were held out from training, but they also guided the choice of the HMM settings, so it is not a blind test.';
export const CAVEAT_CONNECTED = 'Connected is not correct: continuity counts joined-up roads, not whether the route is right.';
export const CAVEAT_LENIENT = 'Accuracy is lenient: a point counts as right when its road is anywhere on the true route, whatever the timing.';
