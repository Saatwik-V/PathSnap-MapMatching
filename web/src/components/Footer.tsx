import { DATA_ATTRIBUTION_LINE, DATA_DOI_URL, DATA_LICENCE_URL, DOCS_URL, OSM_COPYRIGHT_URL, OSM_CREDIT, REPO_URL } from '../lib/content';

export function Footer() {
  return (
    <footer className="foot">
      <div className="foot-grid">
        <p>
          <strong>PathSnap</strong> turns noisy GPS points into the sequence of roads a vehicle drove: candidate roads from a KD-tree, a classifier, HMM
          and Viterbi decoding, then connectivity repair. This page replays saved results; it runs no model.
        </p>
        <ul className="foot-links">
          <li>
            <a href={REPO_URL}>Source code on GitHub</a>
          </li>
          <li>
            <a href={DOCS_URL}>Project documentation</a>
          </li>
          <li>
            <a href={`${REPO_URL}/blob/main/docs/07-replay-data.md`}>What the replay data holds and omits</a>
          </li>
          <li>
            <a href={`${REPO_URL}/blob/main/docs/06-methodology-audit.md`}>Methodology audit</a>
          </li>
        </ul>
        <div className="foot-credits">
          <p>
            Basemap: <a href={OSM_COPYRIGHT_URL}>{OSM_CREDIT}</a>.
          </p>
          <p>
            {DATA_ATTRIBUTION_LINE} <a href={DATA_DOI_URL}>Dataset record</a>, <a href={DATA_LICENCE_URL}>licence text</a>.
          </p>
        </div>
      </div>
    </footer>
  );
}
