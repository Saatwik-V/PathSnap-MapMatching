import { fmtMetres } from '../lib/format';
import type { MomentFacts } from '../lib/moment';

interface Props {
  facts: MomentFacts;
  onStep: (delta: number) => void;
  onClose: () => void;
}

const yesNo = (v: boolean | null) => (v === null ? '\u2014' : v ? 'yes' : 'no');

function verdict(cls: number | null): { text: string; tone: 'ok' | 'bad' | 'off' | 'none' } {
  if (cls === 0 || cls === -1) return { text: 'on the true road', tone: 'ok' };
  if (cls === 1) return { text: 'right street, wrong side', tone: 'bad' };
  if (cls === 2) return { text: 'off the true route', tone: 'off' };
  return { text: '\u2014', tone: 'none' };
}

const CODE_TEXT = ['matched correctly', 'matched to a wrong road', 'matched to the wrong side of the right street'];

/**
 * The moment inspector: what was around one GPS fix. When the story file has the model's own candidates for the fix they are listed with the
 * classifier's score for each; otherwise the roads are the nearest ones of the sampled map and the card says so. Flags the data really carries
 * (per fix) are shown when present, and only then.
 */
export function MomentCard({ facts, onStep, onClose }: Props) {
  const v = verdict(facts.routeClass);
  const c = facts.cands;
  const n = c ? c.prob.length : facts.nearby.length;
  const best = c ? Math.max(...c.prob, 0.0001) : 1;
  return (
    <aside className="sign moment" aria-label="Moment inspector">
      <header className="moment-head">
        <h2>
          Fix {(facts.obs + 1).toLocaleString('en-US')} <small>of {facts.of.toLocaleString('en-US')}</small>
        </h2>
        <div className="moment-nav">
          <button type="button" onClick={() => onStep(-1)} aria-label="Previous fix">
            &lsaquo;
          </button>
          <button type="button" onClick={() => onStep(1)} aria-label="Next fix">
            &rsaquo;
          </button>
          <button type="button" onClick={onClose} aria-label="Close the inspector">
            &times;
          </button>
        </div>
      </header>
      {c ? (
        <>
          <p className="moment-lead">The model scored {n} candidate roads for this fix.</p>
          <ol className="cands" aria-label="Candidate roads, closest first">
            {c.prob.map((p, i) => (
              <li key={i} className={`${i === c.pickHmm ? 'is-pick' : ''}${c.onRoute[i] ? ' is-on' : c.reverse[i] ? ' is-twin' : ''}`}>
                <b>{i + 1}</b>
                <span className="cand-d">{(c.dist[i] as number) < 10 ? (c.dist[i] as number).toFixed(1) : Math.round(c.dist[i] as number)} m</span>
                <span className="cand-bar" aria-hidden="true">
                  <span style={{ width: `${(p / best) * 100}%` }} />
                </span>
                <span className="cand-p">{p.toFixed(2)}</span>
                <span className="cand-tag">{i === c.pickHmm ? 'HMM pick' : c.onRoute[i] ? 'true road' : c.reverse[i] ? 'twin' : ''}</span>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <>
          <p className="moment-lead">
            {n} nearby {n === 1 ? 'road' : 'roads'}
            {facts.nearby[0] ? `, the closest ${fmtMetres(facts.nearby[0].dist)} away` : ''}.
          </p>
          <ol className="moment-roads" aria-label="Nearby roads, closest first">
            {facts.nearby.map((r, i) => (
              <li key={r.arc}>
                <b>{i + 1}</b> {r.dist < 10 ? r.dist.toFixed(1) : Math.round(r.dist)} m
              </li>
            ))}
          </ol>
        </>
      )}
      <dl className="moment-facts">
        {facts.stageCode !== null && (
          <div>
            <dt>This stage</dt>
            <dd className={facts.stageCode === 0 ? 'tone-ok' : 'tone-bad'}>{CODE_TEXT[facts.stageCode] ?? '\u2014'}</dd>
          </div>
        )}
        <div>
          <dt>PathSnap&rsquo;s road here</dt>
          <dd className={`tone-${v.tone}`}>{v.text}</dd>
        </div>
        {facts.snapDist !== null && (
          <div>
            <dt>Fix to route</dt>
            <dd>{fmtMetres(facts.snapDist)}</dd>
          </div>
        )}
        {!c && facts.nearestOnRoute !== null && (
          <div title="Naive baseline: the single closest candidate road, from the saved per-fix flags">
            <dt>Closest road is on the route</dt>
            <dd>{yesNo(facts.nearestOnRoute)}</dd>
          </div>
        )}
        {!c && facts.trueInTop10 !== null && (
          <div title="Ceiling of candidate generation: the true road is among the 10 candidates, from the saved per-fix flags">
            <dt>True road in the top 10</dt>
            <dd>{yesNo(facts.trueInTop10)}</dd>
          </div>
        )}
        {facts.speedKmh !== null && (
          <div>
            <dt>Speed</dt>
            <dd>{Math.round(facts.speedKmh)} km/h</dd>
          </div>
        )}
      </dl>
      {!c && <p className="moment-note">Roads come from the sampled map, not the model&rsquo;s own candidate list.</p>}
    </aside>
  );
}
