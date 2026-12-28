import { useState } from 'react';
import type { Api } from '../lib/api';
import { REPO_URL } from '../lib/content';
import { FUTURE, LIMITS, STAGES, TEAM, type MethodStage, type StageId } from '../lib/method';
import { useAsync } from '../hooks/useAsync';
import { HmmGrid } from '../components/charts/HmmGrid';

function StageDetail({ stage, api }: { stage: MethodStage; api: Api }) {
  const wantGrid = stage.id === 'hmm';
  const models = useAsync(wantGrid ? 'models' : null, (s) => api.getModels(s));
  return (
    <div className="stage-detail" id="stage-detail" aria-live="polite">
      <h3>{stage.name}</h3>
      <p className="does">{stage.does}</p>
      <h4>Settings</h4>
      <dl className="settings">
        {stage.params.map((p) => (
          <div key={p.label}>
            <dt>{p.label}</dt>
            <dd>{p.value}</dd>
          </div>
        ))}
      </dl>
      <h4>Evidence</h4>
      <ul className="evidence">
        {stage.evidence.map((e) => (
          <li key={e.text}>
            {e.text} <a href={`${REPO_URL}/blob/main/${e.source}`}>{e.source}</a>
          </li>
        ))}
      </ul>
      {wantGrid && models.data?.hmm && (
        <>
          <h4>The grid sigma and beta were chosen from</h4>
          <HmmGrid grid={models.data.hmm} />
          <p className="aside">All 20 settings land within about two points of each other. The chosen cell was picked on the same ten trips it is scored on.</p>
        </>
      )}
    </div>
  );
}

export default function MethodView({ api }: { api: Api }) {
  const [active, setActive] = useState<StageId>('hmm');
  const stage = STAGES.find((s) => s.id === active) ?? (STAGES[0] as MethodStage);
  return (
    <div className="page page-method">
      <header className="page-head">
        <h1>Method</h1>
        <p className="lede">
          PathSnap turns noisy GPS points into the sequence of roads a vehicle drove. These are its stages. Hover, tap or tab to a stage for what it does, its settings and the evidence for it in the repository's documents.
        </p>
        <p>
          To see the decoding step by step on a small made-up road network, open <a href="#/how">How it works</a>.
        </p>
      </header>

      <section className="block" aria-labelledby="m-flow">
        <h2 id="m-flow">The pipeline</h2>
        <ol className="flow" aria-label="Pipeline stages">
          {STAGES.map((s, i) => (
            <li key={s.id}>
              <button
                type="button"
                className="flow-node"
                aria-pressed={active === s.id}
                aria-controls="stage-detail"
                onClick={() => setActive(s.id)}
                onMouseEnter={() => setActive(s.id)}
                onFocus={() => setActive(s.id)}
              >
                <span className="flow-n">{i + 1}</span>
                <span className="flow-name">{s.name}</span>
                <span className="flow-short">{s.short}</span>
              </button>
            </li>
          ))}
        </ol>
        <StageDetail stage={stage} api={api} key={stage.id} />
        <p className="aside">
          This is the real pipeline, run offline on the course dataset. The replay shows its saved output; nothing on this site runs these stages. The decoder lives in <code>hmm_viterbi/viterbi.py</code> in the repository.
        </p>
      </section>

      <section className="block" aria-labelledby="m-team">
        <h2 id="m-team">Who built what</h2>
        <p className="lede">PathSnap was a four-person course hackathon project (UE24CS352A, PES University). As the repository's README and interview guide state it:</p>
        <dl className="team">
          {TEAM.map((t) => (
            <div key={t.who}>
              <dt>{t.who}</dt>
              <dd>{t.did}</dd>
            </div>
          ))}
        </dl>
        <p className="aside">
          The later hardening pass (tests, CI, configuration, checksums, the demo viewers and the documentation) and this replay site were done afterwards and are listed in{' '}
          <a href={`${REPO_URL}/blob/main/docs/02-what-changed.md`}>docs/02-what-changed.md</a>.
        </p>
      </section>

      <section className="block two" aria-labelledby="m-limits">
        <div>
          <h2 id="m-limits">Limits</h2>
          <ul className="notes">
            {LIMITS.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
        <div>
          <h2 id="m-future">What would come next</h2>
          <ul className="notes">
            {FUTURE.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          <p className="aside">
            More on the evaluation: <a href={`${REPO_URL}/blob/main/docs/06-methodology-audit.md`}>methodology audit</a>.
          </p>
        </div>
      </section>
    </div>
  );
}
