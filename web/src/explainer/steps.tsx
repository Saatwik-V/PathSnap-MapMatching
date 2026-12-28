import { arrowFor, directionFactor, graphIndexFor, GRAPH_CUTOFF_M, HMM_BETA_M, HMM_SIGMA_M, REAL_K, isOnRoute, type Arc, type Repair, type Variant } from '../lib/hmm';
import { Trellis } from './Trellis';
import type { Model } from './model';
import { Segmented } from './ui';
import { at, pct } from './util';

const m1 = (v: number) => (Number.isFinite(v) ? `${v.toFixed(v < 10 ? 1 : 0)} m` : 'no path');
const road = (a: Arc) => `#${a.id} ${arrowFor(a.heading)}`;

function Real({ children }: { children: React.ReactNode }) {
  return (
    <details className="hw-real">
      <summary>How the real pipeline differs here</summary>
      <div>{children}</div>
    </details>
  );
}

function FixPicker({ sel, total, onSel, label }: { sel: number; total: number; onSel: (i: number) => void; label: string }) {
  return (
    <div className="hw-picker">
      <button type="button" className="hw-btn sq" aria-label="Previous fix" onClick={() => onSel(Math.max(0, sel - 1))} disabled={sel <= 0}>
        ‹
      </button>
      <div className="hw-picker-mid">
        <label htmlFor="hw-fix">{label}</label>
        <input
          id="hw-fix"
          className="hw-range"
          type="range"
          min={0}
          max={total - 1}
          value={sel}
          aria-valuetext={`fix ${sel + 1} of ${total}`}
          style={{ '--fill': `${(sel / Math.max(1, total - 1)) * 100}%` } as React.CSSProperties}
          onChange={(e) => onSel(Number(e.target.value))}
        />
      </div>
      <b className="hw-pos">
        {sel + 1}/{total}
      </b>
      <button type="button" className="hw-btn sq" aria-label="Next fix" onClick={() => onSel(Math.min(total - 1, sel + 1))} disabled={sel >= total - 1}>
        ›
      </button>
    </div>
  );
}

/* ---------------------------------------------------------------- start */

export function StartPanel({ onDrive, driven, onNext }: { onDrive: () => void; driven: boolean; onNext: () => void }) {
  return (
    <div className="hw-panel">
      <h3 className="hw-h">Noisy GPS in, the roads actually driven out</h3>
      <p className="hw-lede">
        A car drove the route shaded blue. The receiver reports only the yellow dots: positions with error. Map matching turns those dots back into the sequence of roads.
      </p>
      <ol className="hw-start">
        <li>
          <b>Drive the car.</b> Fixes arrive one by one, like a live feed.
          <button type="button" className="hw-btn primary" onClick={onDrive}>
            {driven ? 'Drive again' : 'Drive the car'}
          </button>
        </li>
        <li>
          <b>Drag the GPS noise slider.</b> The dots scatter and the two readouts under the map change. Push it to the end: both methods fail, and that is shown honestly.
        </li>
        <li>
          <b>Walk the four steps in order.</b>
          <button type="button" className="hw-btn" onClick={onNext}>
            Go to step 1
          </button>
        </li>
      </ol>
      <h4 className="hw-h4">The pipeline in one line</h4>
      <ol className="hw-flow" aria-label="Pipeline stages">
        <li>
          <b>1 Candidates</b>
          <span>nearest roads per fix</span>
        </li>
        <li>
          <b>2 Transitions</b>
          <span>can the car get from road to road?</span>
        </li>
        <li>
          <b>3 Viterbi</b>
          <span>best whole path</span>
        </li>
        <li>
          <b>4 Repair</b>
          <span>join any gaps</span>
        </li>
      </ol>
      <div className="hw-facts">
        <h4 className="hw-h4">What the real pipeline used and scored</h4>
        <dl>
          <dt>Candidates per fix</dt>
          <dd>K = {REAL_K}</dd>
          <dt>Emission</dt>
          <dd>classifier probability (12 features, tuned HistGradientBoosting) times a Gaussian on distance, sigma = {HMM_SIGMA_M} m</dd>
          <dt>Transition</dt>
          <dd>beta = {HMM_BETA_M} m, search cutoff {GRAPH_CUTOFF_M} m</dd>
          <dt>Accuracy, 10 held-out trips</dt>
          <dd>86.3% classifier alone, 88.9% with the HMM. Sigma and beta were chosen on these same trips, so it is a development number.</dd>
          <dt>Route continuity</dt>
          <dd>76.8% to 90.4% with the HMM to 99.0% after repair. Continuity says the route joins up, not that it is right.</dd>
        </dl>
        <p className="hw-small">Those figures are saved results from the real data; nothing on this page produces them. This page runs a toy of the same method.</p>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------- candidates */

export function CandidatesPanel(p: { model: Model; sel: number; onSel: (i: number) => void; onK: (k: number) => void }) {
  const { model, sel } = p;
  const { net, fixes, dec } = model;
  const f = at(fixes, sel);
  const cs = at(dec.cands, sel);
  const truthRank = cs.findIndex((c) => c.arc === f.truthArc);
  const sigma = dec.options.sigma;
  return (
    <div className="hw-panel">
      <p className="hw-kicker">Step 1 of 4</p>
      <h3 className="hw-h">Candidates: which roads could this fix be on?</h3>
      <p className="hw-lede">
        For every fix the pipeline keeps the K nearest roads as candidates. Pick a fix (click a dot or use the slider): the dashed circle reaches the farthest candidate, and each numbered
        foot marks the closest point on that road.
      </p>
      <FixPicker sel={sel} total={fixes.length} onSel={p.onSel} label="Fix" />
      <div className="hw-kbar">
        <span id="hw-k">Candidates per fix, K</span>
        <div className="hw-step" role="group" aria-labelledby="hw-k">
          <button type="button" className="hw-btn sq" aria-label="Fewer candidates" disabled={model.params.k <= 1} onClick={() => p.onK(model.params.k - 1)}>
            −
          </button>
          <output className="hw-val" aria-live="off">
            {model.params.k}
          </output>
          <button type="button" className="hw-btn sq" aria-label="More candidates" disabled={model.params.k >= REAL_K} onClick={() => p.onK(model.params.k + 1)}>
            +
          </button>
        </div>
        <span className="hw-small">real pipeline: {REAL_K}</span>
      </div>
      <table className="hw-tbl">
        <caption>
          Candidates for fix {sel + 1}. The toy's emission is exp(-d²/(2σ²)) with σ = {sigma} m, the project's HMM setting (not the noise you set).
        </caption>
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">Road</th>
            <th scope="col" className="num">
              Distance
            </th>
            <th scope="col" className="num">
              Toy emission
            </th>
            <th scope="col">Truth</th>
          </tr>
        </thead>
        <tbody>
          {cs.map((c, r) => (
            <tr key={c.arc} className={c.arc === f.truthArc ? 'hit' : ''}>
              <th scope="row">{r + 1}</th>
              <td>{road(at(net.arcs, c.arc))}</td>
              <td className="num">{c.dist.toFixed(1)} m</td>
              <td className="num">
                <span className="hw-bar" style={{ width: `${Math.round(at(at(dec.emission, sel), r) * 100)}%` }} aria-hidden="true" />
                {at(at(dec.emission, sel), r).toFixed(2)}
              </td>
              <td>{c.arc === f.truthArc ? 'the car was here' : isOnRoute(net, c.arc, false) ? 'on the route' : isOnRoute(net, c.arc, true) ? 'twin of a route road' : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={truthRank < 0 ? 'hw-warn' : 'hw-small'}>
        {truthRank < 0
          ? 'The road the car was really on is not among the candidates for this fix. Nothing later in the pipeline can recover it, which is why K matters.'
          : `The road the car was on is candidate ${truthRank + 1}.`}
      </p>
      <Real>
        <p>
          The real emission is not a bare Gaussian. It is the classifier's probability that the road is on the true route, computed from 12 features, multiplied by the same distance term with sigma = {HMM_SIGMA_M} m. The
          features are perp_dist, proj_ratio, heading_error, heading_cos, arc_length, dist_to_start, dist_to_end, speed_mps, delta_t, candidate_rank, dist_diff_endpoints and traversal_time_est. The classifier is a tuned
          HistGradientBoosting model. The toy has no classifier, so its emission is the distance term alone.
        </p>
        <p>
          The real candidates come from a KD-tree over road midpoints with K = {REAL_K}, then exact distances. A very long road whose midpoint is far from a fix can be missed (1.8% of points have no correct candidate on the
          test trips). The toy ranks by exact distance, so it does not show that miss.
        </p>
      </Real>
    </div>
  );
}

/* ---------------------------------------------------------- transitions */

export function TransitionsPanel(p: {
  model: Model;
  t: number;
  onSel: (i: number) => void;
  hover: [number, number] | null;
  onHover: (h: [number, number] | null) => void;
  variant: Variant;
  onVariant: (v: Variant) => void;
}) {
  const { model, t } = p;
  const { net, dec, fixes } = model;
  const from = at(dec.cands, t);
  const to = at(dec.cands, t + 1);
  const all: { i: number; j: number; prob: number }[] = [];
  from.forEach((_, i) => to.forEach((__, j) => all.push({ i, j, prob: dec.transition(t + 1, i, j).prob })));
  all.sort((a, b) => b.prob - a.prob);
  const top = all.slice(0, 7);
  const cur = p.hover ?? ([at(all, 0).i, at(all, 0).j] as [number, number]);
  const tr = dec.transition(t + 1, cur[0], cur[1]);
  const a = at(net.arcs, at(from, cur[0]).arc);
  const b = at(net.arcs, at(to, cur[1]).arc);
  const touching = a.v === b.u;
  return (
    <div className="hw-panel">
      <p className="hw-kicker">Step 2 of 4</p>
      <h3 className="hw-h">Transitions: can the car get from that road to this one?</h3>
      <p className="hw-lede">
        Between two consecutive fixes the car moved about {m1(at(dec.straight, t + 1))} in a straight line. A transition is believable when the distance by road is close to that. Each line joins a candidate at fix
        A to a candidate at fix B; <b>thicker means a higher score</b>. Hover a line, or pick a row below.
      </p>
      <FixPicker sel={t} total={fixes.length - 1} onSel={p.onSel} label="Fix A (fix B is the next one)" />
      <Segmented
        name="variant2"
        legend="Route distance is measured as"
        value={p.variant === 'points' ? 'points' : 'project'}
        onChange={p.onVariant}
        options={[
          { value: 'points', label: 'between the two points', sub: 'textbook, the toy default' },
          { value: 'project', label: 'end of road to start of next', sub: "the project's code" },
        ]}
      />
      <div className="hw-formula" role="group" aria-label="Selected transition">
        <p>
          <b>
            {road(a)} → {road(b)}
          </b>{' '}
          <span className="hw-small">{touching ? 'they touch' : a.id === b.id ? 'same road' : 'not touching'}</span>
        </p>
        <dl>
          <dt>Route distance</dt>
          <dd>{m1(tr.routeM)}</dd>
          <dt>Straight line A to B</dt>
          <dd>{m1(tr.straightM)}</dd>
          <dt>Score</dt>
          <dd>
            {Number.isFinite(tr.routeM) ? `exp(−|${tr.routeM.toFixed(0)} − ${tr.straightM.toFixed(0)}| / ${HMM_BETA_M}) = ` : `no path within ${GRAPH_CUTOFF_M} m, so the floor `}
            <b>{tr.base < 0.001 ? tr.base.toExponential(1) : tr.base.toFixed(3)}</b>
          </dd>
        </dl>
      </div>
      <table className="hw-tbl">
        <caption>Highest-scoring transitions from fix A to fix B (beta = {HMM_BETA_M} m)</caption>
        <thead>
          <tr>
            <th scope="col">From</th>
            <th scope="col">To</th>
            <th scope="col" className="num">
              Route
            </th>
            <th scope="col" className="num">
              Score
            </th>
          </tr>
        </thead>
        <tbody>
          {top.map((r) => {
            const x = dec.transition(t + 1, r.i, r.j);
            const on = cur[0] === r.i && cur[1] === r.j;
            return (
              <tr key={`${r.i}-${r.j}`} className={on ? 'hit' : ''}>
                <td>
                  <button type="button" className="hw-link" aria-pressed={on} onClick={() => p.onHover(on ? null : [r.i, r.j])}>
                    {road(at(net.arcs, at(from, r.i).arc))}
                  </button>
                </td>
                <td>{road(at(net.arcs, at(to, r.j).arc))}</td>
                <td className="num">{m1(x.routeM)}</td>
                <td className="num">{r.prob.toFixed(3)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <Real>
        <p>
          The formula is the project's: exp(−|route distance − straight-line distance| / beta), with beta = {HMM_BETA_M} m, a {GRAPH_CUTOFF_M} m search cutoff, and a floor of 0.000001 when no path exists. The one
          difference is how the route distance is taken. The project measures it from the <b>end</b> of one road to the <b>start</b> of the next (0 when they touch, and 0 for the same road), so it ignores where on the roads
          the two fixes sit. The toy defaults to the textbook measure between the two points on the roads. Switch the control above to see the project's version; Step 5 shows why that choice matters.
        </p>
      </Real>
    </div>
  );
}

/* -------------------------------------------------------------- viterbi */

export function ViterbiPanel(p: {
  model: Model;
  n: number;
  playing: boolean;
  onPlay: () => void;
  onStep: (d: number) => void;
  onReset: () => void;
  onEnd: () => void;
  sel: number;
  onSel: (t: number) => void;
  showBaseline: boolean;
  showHmm: boolean;
  onBaseline: (v: boolean) => void;
  onHmm: (v: boolean) => void;
  reduced: boolean;
}) {
  const { model, n } = p;
  const T = model.fixes.length;
  const phase = n === 0 ? 'Ready' : n < T ? `Forward pass: column ${n} of ${T}` : n === T ? 'Forward pass done' : n < 2 * T ? `Backtracking: ${n - T} of ${T} fixes` : 'Done: the best path is lit on the map';
  const acc = model.acc;
  return (
    <div className="hw-panel">
      <p className="hw-kicker">Step 3 of 4</p>
      <h3 className="hw-h">Viterbi: the best whole path, not the best road per fix</h3>
      <p className="hw-lede">
        Each column is a fix and each dot a candidate road. Moving right, every dot keeps only its best way of getting there (the line back to a dot in the previous column) and a running score. At the last column the
        best dot is chosen and the lines are followed back to the start. Brighter dots have a better running score.
      </p>
      <div className="hw-transport" role="group" aria-label="Viterbi playback">
        <button type="button" className="hw-btn" onClick={p.onReset} disabled={n === 0}>
          Reset
        </button>
        <button type="button" className="hw-btn" onClick={() => p.onStep(-1)} disabled={n === 0} aria-label="Step back">
          ‹ Back
        </button>
        <button type="button" className="hw-btn primary" onClick={p.onPlay} aria-pressed={p.playing}>
          {p.playing ? 'Pause' : n >= 2 * T ? 'Replay' : n === 0 ? 'Play' : 'Resume'}
        </button>
        <button type="button" className="hw-btn" onClick={() => p.onStep(1)} disabled={n >= 2 * T} aria-label="Step forward">
          Step ›
        </button>
        <button type="button" className="hw-btn" onClick={p.onEnd} disabled={n >= 2 * T}>
          Skip to end
        </button>
      </div>
      <p className="hw-phase" aria-hidden="true">
        {phase}
        {p.reduced ? ' (animation is off; use Step)' : ''}
      </p>
      <Trellis model={model} n={n} sel={p.sel} onSelect={p.onSel} />
      <ul className="hw-key">
        <li>
          <i className="k-node" /> candidate, brighter = better running score
        </li>
        <li>
          <i className="k-ring" /> the road the car was really on
        </li>
        <li>
          <i className="k-near" /> the nearest road (a dot below it means the HMM overruled it)
        </li>
      </ul>
      <div className="hw-toggles">
        <label className="hw-check">
          <input type="checkbox" checked={p.showBaseline} onChange={(e) => p.onBaseline(e.target.checked)} />
          <span>
            <i className="sw base" /> Nearest road: {pct(acc.nearest.onRoute)} on the route
          </span>
        </label>
        <label className="hw-check">
          <input type="checkbox" checked={p.showHmm} onChange={(e) => p.onHmm(e.target.checked)} />
          <span>
            <i className="sw hmm" /> HMM: {pct(acc.hmm.onRoute)} on the route
          </span>
        </label>
      </div>
      <Real>
        <p>
          The recurrence is the project's, in log space: score(road j at fix t) = best over roads i at fix t−1 of [score(i) + log transition(i→j)] + log emission(j), then follow the stored back-pointers from the best last
          road. Ties keep the first candidate. The real run does this over every GPS point of a trip with K = {REAL_K}; its saved result is 88.9% against 86.3% for the classifier alone on the 10 test trips.
        </p>
        <p>
          The nearest-road baseline here is not the project's baseline. The project compares against its classifier alone, which already uses heading, and gets 86.3%. A bare nearest road is a weaker baseline, so the toy gap
          between the two lines is larger than the real one.
        </p>
      </Real>
    </div>
  );
}

/* --------------------------------------------------------------- repair */

export function RepairPanel(p: {
  model: Model;
  matched: number[];
  removed: ReadonlySet<number>;
  rep: Repair;
  before: number;
  after: number;
  progress: number;
  onToggle: (i: number) => void;
  onMakeGap: () => void;
  onRepair: () => void;
  onReset: () => void;
}) {
  const { model, matched, removed, rep } = p;
  const net = model.net;
  const nGaps = rep.gaps.length;
  const repaired = p.progress >= nGaps && nGaps > 0;
  return (
    <div className="hw-panel">
      <p className="hw-kicker">Step 4 of 4</p>
      <h3 className="hw-h">Repair: join the gaps with real roads</h3>
      <p className="hw-lede">
        Viterbi can pick two roads that do not meet. Repair walks the matched roads in order and, where the next one does not start where the last ended, inserts the shortest path between them, but only within
        {' '}{GRAPH_CUTOFF_M} m. It never changes which road a fix was matched to. Here you can break the route yourself: click a matched road on the map, or press a chip below, to take it out.
      </p>
      <div className="hw-chips" role="group" aria-label="Matched roads in order. Press one to take it out or put it back.">
        <ul>
          {matched.map((id, i) => (
            <li key={`${id}-${i}`}>
              <button type="button" className={`hw-chip${removed.has(i) ? ' off' : ''}`} aria-pressed={removed.has(i)} onClick={() => p.onToggle(i)}>
                <span>{road(at(net.arcs, id))}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="hw-transport">
        <button type="button" className="hw-btn" onClick={p.onMakeGap} disabled={removed.size > 0}>
          Make a gap for me
        </button>
        <button type="button" className="hw-btn primary" onClick={p.onRepair} disabled={nGaps === 0 || repaired}>
          Repair {nGaps > 0 ? `${nGaps} ${nGaps === 1 ? 'gap' : 'gaps'}` : ''}
        </button>
        <button type="button" className="hw-btn" onClick={p.onReset} disabled={removed.size === 0 && p.progress === 0}>
          Put all back
        </button>
      </div>
      <dl className="hw-stats">
        <div>
          <dt>Gaps</dt>
          <dd>{nGaps}</dd>
        </div>
        <div>
          <dt>Repaired</dt>
          <dd>{Math.min(p.progress, rep.nRepaired + rep.nUnrepairable) > 0 ? rep.gaps.slice(0, p.progress).filter((g) => g.bridge).length : 0}</dd>
        </div>
        <div>
          <dt>Too far ({GRAPH_CUTOFF_M} m)</dt>
          <dd>{rep.nUnrepairable}</dd>
        </div>
        <div>
          <dt>Continuity</dt>
          <dd>
            {p.before.toFixed(0)}% → {(repaired || nGaps === 0 ? p.after : p.before).toFixed(0)}%
          </dd>
        </div>
      </dl>
      <p className="hw-small">
        {nGaps === 0
          ? removed.size === 0
            ? 'The matched route is already connected here, so there is nothing to repair. Take a road out to make a gap.'
            : 'Nothing to repair.'
          : rep.nUnrepairable > 0
            ? 'A gap wider than the cutoff stays open. The pipeline counts it as a real disconnection instead of inventing a path.'
            : repaired
              ? 'The green dashed roads are the shortest-path bridges. They connect the route but do not add any matched points.'
              : 'Dashed plum lines mark where the matched roads do not meet.'}
      </p>
      <Real>
        <p>
          This is repair_route_gaps(): it inspects the already-decoded sequence, and where two consecutive roads are not adjacent it looks up the shortest path in the same cutoff-limited search the transition uses. On
          the 10 test trips it lifts continuity from 90.4% to 99.0% and leaves accuracy unchanged. In the real pipeline the gaps come from Viterbi choosing a disconnected candidate; here you make them by hand, because the
          toy's HMM rarely leaves one.
        </p>
      </Real>
    </div>
  );
}

/* ----------------------------------------------------------------- twin */

export interface TwinInfo {
  fixes: number[];
  focus: number | null;
  counts: { project: number; projectDir: number };
}

export function TwinPanel(p: { model: Model; info: TwinInfo; variant: Variant; onVariant: (v: Variant) => void; onUseProject: () => void; onFocus: (i: number) => void; onSel: (t: number) => void }) {
  const { model, info } = p;
  const { net, fixes, dec } = model;
  const T = fixes.length;
  const f = info.focus;
  const usingProject = p.variant !== 'points';
  let card: React.ReactNode = null;
  if (f !== null) {
    const truth = at(net.arcs, at(fixes, f).truthArc);
    const got = at(net.arcs, at(dec.hmmArcs, f));
    const cs = at(dec.cands, f);
    const ct = cs.find((c) => c.arc === truth.id);
    const cg = cs.find((c) => c.arc === got.id);
    const fx = at(fixes, f);
    const px = f > 0 ? at(fixes, f - 1) : fx;
    const dirOf = (a: Arc) => directionFactor(a.heading, fx.x - px.x, fx.y - px.y);
    const between = graphIndexFor(net).arcDistance(truth.id, got.id);
    card = (
      <>
      <table className="hw-tbl">
        <caption>
          Fix {f + 1}: the car was on road {road(truth)}, the decoder chose its twin {road(got)}
        </caption>
        <thead>
          <tr>
            <th scope="col">Quantity</th>
            <th scope="col">True road {road(truth)}</th>
            <th scope="col">Twin {road(got)}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Distance to the fix</th>
            <td>{ct ? `${ct.dist.toFixed(1)} m` : 'not a candidate'}</td>
            <td>{cg ? `${cg.dist.toFixed(1)} m` : '—'}</td>
          </tr>
          <tr>
            <th scope="row">Toy emission</th>
            <td>{ct ? at(at(dec.emission, f), cs.indexOf(ct)).toFixed(3) : '—'}</td>
            <td>{cg ? at(at(dec.emission, f), cs.indexOf(cg)).toFixed(3) : '—'}</td>
          </tr>
          <tr>
            <th scope="row">What-if direction factor</th>
            <td>{dirOf(truth).toFixed(2)}</td>
            <td>{dirOf(got).toFixed(2)}</td>
          </tr>
        </tbody>
      </table>
      <p className="hw-small">
        Route distance from the true road to its twin, end to start: <b>{m1(between)}</b>.{' '}
        {between === 0 ? 'Zero, exactly like staying on the same road, so the project\'s transition cannot prefer either.' : 'Not zero here: these two are separate carriageways, so a switch needs a loop and the transition does charge for it.'}
      </p>
      </>
    );
  }
  return (
    <div className="hw-panel">
      <p className="hw-kicker">Step 5: the error that remains</p>
      <h3 className="hw-h">The direction twin: right road, wrong way</h3>
      <p className="hw-lede">
        A street is two roads in the data: one for each direction, with the same end points and almost the same line. Distance cannot tell them apart, and in the project's transition the route distance from a
        road to its twin is 0 m, exactly like staying put. So the decoder can swap to the twin from one fix to the next. The route stays connected, the street is right and the direction is wrong.
      </p>
      <p className="hw-callout">
        <b>This is a known error, not a feature.</b> In the project's saved results about 40% of the wrong points (pooled over the 10 test trips) are the opposite-direction twin of a route road. The real pipeline does
        <b> not</b> use a direction-aware transition: it is listed as the next improvement and was never built or tested. The toggle below exists only in this toy, to show why the error happens.
      </p>
      {!usingProject ? (
        <div className="hw-switch-note">
          <p>The toy is using the textbook route distance, which already charges for a U-turn at a junction, so it hides most of this. Switch to the project's measure to see the failure.</p>
          <p className="hw-small">The button also sets sampling to every 3rd fix if it is sparser: the project's measure ignores where on a road a fix sits, so it needs fixes much closer together than a road is long (see the note under the map).</p>
          <button type="button" className="hw-btn primary" onClick={p.onUseProject}>
            Use the project's route distance
          </button>
        </div>
      ) : (
        <>
          <Segmented
            name="variant5"
            legend="Direction information in the transition"
            value={p.variant}
            onChange={p.onVariant}
            options={[
              { value: 'project', label: 'Without', sub: 'as in the project' },
              { value: 'projectDir', label: 'With', sub: 'what-if, toy only' },
            ]}
          />
          <dl className="hw-stats">
            <div>
              <dt>Twin errors without</dt>
              <dd>
                {info.counts.project} of {T}
              </dd>
            </div>
            <div>
              <dt>Twin errors with</dt>
              <dd>
                {info.counts.projectDir} of {T}
              </dd>
            </div>
          </dl>
          <p className="hw-small">
            The what-if term multiplies each transition by exp(−2 (1 − cos θ)), where θ is the angle between the road's direction and the movement between the two fixes. A road pointing against the motion scores
            about 0.02 times as much. Its direction signal is the same noisy movement between fixes, so it weakens as the noise grows or as fixes get sparse.
          </p>
          {info.fixes.length > 0 ? (
            <div className="hw-twin-nav">
              <button type="button" className="hw-btn" onClick={() => p.onFocus((info.fixes.indexOf(f ?? -1) - 1 + info.fixes.length) % info.fixes.length)}>
                ‹ Previous twin error
              </button>
              <span className="hw-pos">
                {Math.max(0, info.fixes.indexOf(f ?? -1)) + 1} of {info.fixes.length}
              </span>
              <button type="button" className="hw-btn" onClick={() => p.onFocus((info.fixes.indexOf(f ?? -1) + 1) % info.fixes.length)}>
                Next twin error ›
              </button>
            </div>
          ) : (
            <p className="hw-small">No fix landed on a twin in this run. Raise the noise or the sampling gap, or re-roll the seed.</p>
          )}
          {card}
        </>
      )}
      <Real>
        <p>
          The real classifier does see two direction features, heading_error and heading_cos, so its emission is not blind to direction, but the heading is taken from the noisy GPS track and the HMM transition has no direction
          term. The report's explanation for the twin errors, that the missing direction signal in the transition is the cause, is a hypothesis, not a tested result. In this toy the effect is reproducible: with the project's route distance
          twins are free to swap, and with the what-if term most of the swaps go away. That says nothing certain about the real data.
        </p>
      </Real>
    </div>
  );
}

export function Differences() {
  const rows: [string, string, string][] = [
    ['Data', 'Course dataset: 80 training trips and 10 held-out test trips. Not published, so this page cannot run it.', 'One made-up trip of about 1.25 km on a 56-node network, with synthetic noise.'],
    ['Candidates', `KD-tree over road midpoints, K = ${REAL_K}, then exact distance.`, 'K nearest by exact distance, K up to 10 (default 6).'],
    ['Emission', 'Classifier probability (12 features) times exp(−d²/(2σ²)), σ = 25 m.', 'exp(−d²/(2σ²)), σ = 25 m. No classifier.'],
    ['Transition', `exp(−|route − straight| / β), β = ${HMM_BETA_M} m, end of road to start of next, ${GRAPH_CUTOFF_M} m cutoff, floor 0.000001.`, "Same formula and cutoff. Defaults to the distance between the two points on the roads; the project's measure is one click away."],
    ['Decoder', 'Viterbi in log space over all points of a trip.', 'Same.'],
    ['Repair', `Shortest-path splice within ${GRAPH_CUTOFF_M} m.`, 'Same. Gaps are made by hand because the toy rarely leaves one.'],
    ['Direction', 'No direction term in the transition. Listed as future work.', 'A what-if term, in Step 5 only.'],
    ['Noise', 'Real GPS: drift, bias, urban canyons, sample gaps.', 'Independent Gaussian noise on every fix, the same size in both axes.'],
    ['Accuracy', 'A fix is right when its road is anywhere on the true route.', 'The same definition, and "either direction" also counts the twin.'],
  ];
  return (
    <section className="hw-card hw-diff" aria-labelledby="hw-diff-h">
      <h3 id="hw-diff-h">Toy versus the real pipeline</h3>
      <div className="hw-scroll" tabIndex={0} role="region" aria-label="Toy and real pipeline table">
        <table className="hw-tbl wide">
          <thead>
            <tr>
              <th scope="col">Part</th>
              <th scope="col">Real pipeline</th>
              <th scope="col">This toy</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([a, b, c]) => (
              <tr key={a}>
                <th scope="row">{a}</th>
                <td>{b}</td>
                <td>{c}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
