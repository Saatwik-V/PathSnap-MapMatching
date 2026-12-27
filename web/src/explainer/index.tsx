import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import {
  TOY_NETWORK, accuracy, decode, graphIndexFor, makeDrive, makeFixes, mixSeed, nearestArcs, noiseFor, repairRoute, continuityPct, twinErrors, SPEED_MPS,
  type Variant,
} from '../lib/hmm';
import './explainer.css';
import { MapStage } from './MapStage';
import { CandidateLayer, RepairLayer, TransitionLayer, TwinLayer, ViterbiLayer } from './layers';
import { STEPS, VARIANT_LABEL, WORLD, type Model, type StepId, type View } from './model';
import { Scoreboard } from './Scoreboard';
import { CandidatesPanel, Differences, RepairPanel, StartPanel, TransitionsPanel, TwinPanel, ViterbiPanel } from './steps';
import { Slider } from './ui';
import { at, clamp, pct, useDebounced, useInterval, useReducedMotion, useTween, useWidth } from './util';

const EMPTY: ReadonlySet<number> = new Set();
/** The toy trip plays back this many times faster than real time. */
const DRIVE_SPEEDUP = 14;

export interface HowItWorksProps {
  /** Colour scheme. The component also reads the shell's design tokens; see docs/10-explainer.md. */
  theme?: 'light' | 'dark';
}

/** Interactive "how it works" explainer: a toy map matcher (candidates, transitions, Viterbi, repair) that runs entirely in the browser. */
export default function HowItWorks({ theme = 'light' }: HowItWorksProps) {
  const reduced = useReducedMotion();
  const drive = useMemo(() => makeDrive(TOY_NETWORK), []);
  const net = TOY_NETWORK;

  const [sigma, setSigma] = useState(14);
  const [gap, setGap] = useState(4);
  const [seed, setSeed] = useState(2027);
  const [k, setK] = useState(6);
  const [variant, setVariant] = useState<Variant>('points');
  const [step, setStep] = useState<StepId>('start');
  const [sel, setSel] = useState(5);
  const [clock, setClock] = useState<number | null>(null);
  const [driving, setDriving] = useState(false);
  const [hover, setHover] = useState<[number, number] | null>(null);
  const [vn, setVn] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [showBase, setShowBase] = useState(true);
  const [showHmm, setShowHmm] = useState(true);
  const [rm, setRm] = useState<{ owner: unknown; set: ReadonlySet<number>; progress: number }>({ owner: null, set: EMPTY, progress: 0 });
  const [twinIdx, setTwinIdx] = useState(0);
  const [showTruth, setShowTruth] = useState(true);
  const [showErr, setShowErr] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [zoom, setZoom] = useState(true);
  const [stageRef, px] = useWidth(WORLD.w);

  /* ---- the model: everything below is recomputed from the sliders in a few milliseconds ---- */
  const noise = useMemo(() => noiseFor(seed, drive.seconds), [seed, drive]);
  const fixes = useMemo(() => makeFixes(drive, noise, sigma, gap), [drive, noise, sigma, gap]);
  const cands = useMemo(() => fixes.map((f) => nearestArcs(net, f.x, f.y, k)), [fixes, k, net]);
  const dec = useMemo(() => decode(fixes, { k, variant }, net, cands), [fixes, k, variant, net, cands]);
  const rep = useMemo(() => repairRoute(dec.hmmArcs, graphIndexFor(net)), [dec, net]);
  const model: Model = useMemo(
    () => ({ net, drive, params: { sigma, gap, seed, k, variant }, fixes, dec, acc: { nearest: accuracy(dec.nearestArcs), hmm: accuracy(dec.hmmArcs) }, repair: rep }),
    [net, drive, sigma, gap, seed, k, variant, fixes, dec, rep],
  );
  const T = fixes.length;
  const selC = clamp(sel, 0, T - 1);
  const tPair = clamp(selC, 0, T - 2);
  const n = Math.min(vn, 2 * T);
  const deferredModel = useDeferredValue(model);

  /* ---- driving the car ---- */
  const started = clock !== null;
  const done = clock !== null && clock >= drive.seconds;
  const shown = clock === null ? 0 : done ? T : fixes.filter((f) => f.t <= clock).length;
  const revealAll = useCallback(() => {
    setClock(drive.seconds);
    setDriving(false);
  }, [drive.seconds]);
  const startDrive = () => {
    if (reduced) return revealAll();
    setClock(0);
    setDriving(true);
  };
  const toggleDrive = () => {
    if (driveOn) setDriving(false);
    else if (started && !done) setDriving(true);
    else startDrive();
  };
  const driveOn = driving && !done;
  useInterval(driveOn, 33, () => setClock((c) => Math.min(drive.seconds, (c ?? 0) + 0.033 * DRIVE_SPEEDUP)));
  const touch = () => {
    if (clock === null) revealAll();
  };
  const goStep = (s: StepId) => {
    if (s !== 'start') touch();
    setStep(s);
    setHover(null);
  };

  /* ---- viterbi playback ---- */
  const running = playing && n < 2 * T;
  useInterval(running, reduced ? 250 : 110, () => setVn((v) => Math.min(2 * T, v + 1)));

  /* ---- repair ---- */
  const removed = rm.owner === dec ? rm.set : EMPTY;
  const progress = rm.owner === dec ? rm.progress : 0;
  const keptSeq = useMemo(() => rep.matched.filter((_, i) => !removed.has(i)), [rep.matched, removed]);
  const repRes = useMemo(() => repairRoute(keptSeq, graphIndexFor(net)), [keptSeq, net]);
  const before = continuityPct(keptSeq, net);
  const after = continuityPct(repRes.sequence, net);
  const toggleRemoved = (i: number) => {
    const s = new Set(removed);
    if (s.has(i)) s.delete(i);
    else s.add(i);
    setRm({ owner: dec, set: s, progress: 0 });
  };
  const makeGap = () => {
    const mid = Math.floor(rep.matched.length / 2);
    setRm({ owner: dec, set: new Set([mid]), progress: 0 });
  };
  useInterval(rm.owner === dec && rm.progress > 0 && rm.progress < repRes.gaps.length, 450, () => {
    setRm((r) => (r.owner === dec ? { ...r, progress: Math.min(repRes.gaps.length, r.progress + 1) } : r));
  });
  const doRepair = () => setRm({ owner: dec, set: removed, progress: reduced ? repRes.gaps.length : 1 });

  /* ---- twin ---- */
  const twinFixes = useMemo(() => twinErrors(dec.hmmArcs, net), [dec, net]);
  const twinCounts = useMemo(() => {
    if (step !== 'twin') return { project: 0, projectDir: 0 };
    const c = (v: Variant) => twinErrors(decode(fixes, { k, variant: v }, net, cands).hmmArcs, net).length;
    return { project: c('project'), projectDir: c('projectDir') };
  }, [step, fixes, k, net, cands]);
  const twinFocus = twinFixes.length ? at(twinFixes, twinIdx % twinFixes.length) : null;

  /* ---- global controls ---- */
  const reroll = () => setSeed((s) => mixSeed(s, 7) % 100000);
  const setNoise = (v: number) => {
    touch();
    setSigma(v);
  };
  const setGapV = (v: number) => {
    touch();
    setGap(v);
  };

  /* ---- what is read out ---- */
  const accN = model.acc.nearest.onRoute;
  const accH = model.acc.hmm.onRoute;
  const verdict =
    accH >= 0.9 && accH - accN > 0.1
      ? 'The HMM holds the route while the nearest road wanders off it.'
      : Math.max(accH, accN) < 0.6
        ? 'Both fail. The noise is now about as big as the street spacing, so the dots no longer say which road the car was on.'
        : accH - accN > 0.05
          ? 'The HMM is still ahead, but it is starting to slip.'
          : accH >= 0.9
            ? 'Little noise: the nearest road is already right, so there is nothing for the HMM to fix.'
            : 'The two methods are close here.';
  const message = useMemo(() => {
    const base = `${at(STEPS, STEPS.findIndex((s) => s.id === step)).title}. `;
    if (step === 'start') return `${base}Nearest road ${pct(accN)} on the route, HMM ${pct(accH)}.`;
    if (step === 'candidates') {
      const cs = at(dec.cands, selC);
      const r = cs.findIndex((c) => c.arc === at(fixes, selC).truthArc);
      return `${base}Fix ${selC + 1} of ${T}. The nearest of ${k} candidates is ${at(cs, 0).dist.toFixed(1)} metres away. ${r < 0 ? 'The road the car was on is not a candidate.' : `The road the car was on is candidate ${r + 1}.`}`;
    }
    if (step === 'transitions') {
      let best = { i: 0, j: 0, p: -1 };
      at(dec.cands, tPair).forEach((_, i) => at(dec.cands, tPair + 1).forEach((__, j) => {
        const p = dec.transition(tPair + 1, i, j).prob;
        if (p > best.p) best = { i, j, p };
      }));
      return `${base}Fixes ${tPair + 1} and ${tPair + 2} are ${at(dec.straight, tPair + 1).toFixed(0)} metres apart. The best transition scores ${best.p.toFixed(2)}.`;
    }
    if (step === 'viterbi') return `${base}${n >= 2 * T ? 'Best path found. ' : ''}Nearest road ${pct(accN)} on the route, HMM ${pct(accH)}.`;
    if (step === 'repair') return `${base}${repRes.gaps.length} gaps, ${repRes.nRepaired} repairable, ${repRes.nUnrepairable} too far. Continuity ${before.toFixed(0)} percent, ${after.toFixed(0)} percent after repair.`;
    return `${base}${twinFixes.length} of ${T} fixes matched the opposite-direction twin of a route road.`;
  }, [step, accN, accH, dec, fixes, selC, tPair, k, T, n, repRes, before, after, twinFixes]);
  const spoken = useDebounced(message, 700);

  /* ---- map view: whole map, or zoomed onto the fix (or pair) being looked at ---- */
  const zoomable = step === 'candidates' || step === 'transitions' || (step === 'twin' && variant !== 'points');
  const target = useMemo<View>(() => {
    if (!zoom || !zoomable || shown === 0) return WORLD;
    const A = at(fixes, step === 'twin' ? (twinFocus ?? selC) : step === 'transitions' ? tPair : selC);
    const B = step === 'transitions' ? at(fixes, tPair + 1) : A;
    const cx = (A.x + B.x) / 2;
    const cy = (A.y + B.y) / 2;
    const w = Math.min(WORLD.w, Math.max(step === 'transitions' ? 230 : 280, Math.hypot(A.x - B.x, A.y - B.y) * 2.4 + 90));
    const h = (w * WORLD.h) / WORLD.w;
    return { x: clamp(cx - w / 2, WORLD.x, WORLD.x + WORLD.w - w), y: clamp(cy - h / 2, WORLD.y, WORLD.y + WORLD.h - h), w, h };
  }, [zoom, zoomable, shown, fixes, step, twinFocus, selC, tPair]);
  const view = useTween(target, reduced);
  const u = view.w / px;
  const sparse = variant !== 'points' && gap * SPEED_MPS > 35;

  /* ---- map layers ---- */
  const m = deferredModel;
  const layers =
    shown === 0
      ? null
      : step === 'candidates'
        ? <CandidateLayer model={model} sel={selC} u={u} />
        : step === 'transitions'
          ? <TransitionLayer model={model} t={tPair} hover={hover} onHover={setHover} u={u} />
          : step === 'viterbi'
            ? <ViterbiLayer model={m} n={Math.min(n, 2 * m.fixes.length)} showBaseline={showBase} showHmm={showHmm} u={u} />
            : step === 'repair'
              ? <RepairLayer model={model} matched={rep.matched} removed={removed} rep={repRes} progress={progress} onToggle={toggleRemoved} u={u} />
              : step === 'twin'
                ? <TwinLayer model={model} twinFixes={twinFixes} focus={twinFocus} u={u} />
                : null;

  const stepIndex = STEPS.findIndex((s) => s.id === step);
  const secondsPer = gap;
  return (
    <section className="hw" data-theme={theme} aria-labelledby="hw-title">
      <header className="hw-head">
        <h2 id="hw-title">How PathSnap works</h2>
        <p className="hw-toy" role="note">
          <b>Toy network, not a real map.</b> The method is the same family as the real pipeline.
        </p>
      </header>

      <div className="hw-grid">
        <div className="hw-left">
          <section className="hw-card hw-controls" aria-label="Noise and sampling">
            <Slider
              label="GPS noise (sigma)"
              value={sigma}
              min={0}
              max={100}
              onChange={setNoise}
              valueText={sigma === 0 ? 'none' : `${sigma} m`}
              ends={['perfect', 'extreme']}
            />
            <Slider
              label="Sampling gap"
              value={gap}
              min={1}
              max={10}
              onChange={setGapV}
              valueText={`every ${gap}${gap === 1 ? 'st' : gap === 2 ? 'nd' : gap === 3 ? 'rd' : 'th'} fix`}
              ends={['dense', 'sparse']}
              hint={`${T} fixes, one every ${secondsPer} s: about ${secondsPer * SPEED_MPS} m apart at the toy's ${SPEED_MPS} m/s.`}
            />
            <div className="hw-row">
              <div className="hw-seed">
                <label htmlFor="hw-seed">Seed</label>
                <input id="hw-seed" type="number" min={0} max={99999} value={seed} onChange={(e) => setSeed(clamp(Math.round(Number(e.target.value) || 0), 0, 99999))} />
                <button type="button" className="hw-btn" onClick={reroll}>
                  Re-roll
                </button>
              </div>
              <button type="button" className="hw-btn primary" onClick={toggleDrive} aria-pressed={driveOn}>
                {reduced ? 'Show the fixes' : driveOn ? 'Pause' : started && !done ? 'Resume' : done ? 'Drive again' : 'Drive the car'}
              </button>
            </div>
          </section>

          <div className="hw-stage" ref={stageRef}>
            <MapStage model={model} step={step} sel={selC} onSelect={(i) => setSel(i)} shown={shown} carT={started && !done ? clock : null} showTruth={showTruth} showErrors={showErr} u={u} view={view} layers={layers} />
            <div className="hw-scale" style={{ width: `${100 / u}px` }} aria-hidden="true">
              <span>100 m</span>
            </div>
            {!started && (
              <div className="hw-intro">
                <div>
                  <p className="hw-kicker">Start here</p>
                  <p className="hw-intro-t">A car drove the blue route. We only get noisy dots.</p>
                  <button type="button" className="hw-btn primary big" onClick={startDrive}>
                    {reduced ? 'Show the fixes' : 'Drive the car'}
                  </button>
                  <button type="button" className="hw-link" onClick={revealAll}>
                    or show every fix at once
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="hw-below">
            <div className="hw-readout">
              <div className="hw-meter">
                <span className="hw-meter-l">
                  <i className="sw base" /> Nearest road
                </span>
                <span className="hw-track">
                  <span style={{ width: `${accN * 100}%` }} className="base" />
                </span>
                <b>{started ? pct(accN) : '–'}</b>
              </div>
              <div className="hw-meter">
                <span className="hw-meter-l">
                  <i className="sw hmm" /> HMM
                </span>
                <span className="hw-track">
                  <span style={{ width: `${accH * 100}%` }} className="hmm" />
                </span>
                <b>{started ? pct(accH) : '–'}</b>
              </div>
              <p className="hw-verdict">{started ? verdict : 'Press Drive the car, then drag the noise slider.'}</p>
              <p className="hw-small">
                Fixes whose matched road is on the true route, direction included (the project's definition). Ignoring direction: nearest {pct(model.acc.nearest.anyDirection)}, HMM {pct(model.acc.hmm.anyDirection)}. Decoder: {VARIANT_LABEL[variant]}.
              </p>
              {sparse && (
                <p className="hw-warn">
                  Fixes are {gap * SPEED_MPS} m apart, close to a toy road's length (65 to 75 m). The project's route distance ignores where on a road a fix sits, so it breaks down when fixes are this sparse. Real data is 1 Hz, about 10 m apart. Try every 1st to 3rd fix.
                </p>
              )}
            </div>
            <div className="hw-toggles">
              <label className="hw-check">
                <input type="checkbox" checked={showTruth} onChange={(e) => setShowTruth(e.target.checked)} />
                <span>
                  <i className="sw truth" /> True route
                </span>
              </label>
              {zoomable && (
                <label className="hw-check">
                  <input type="checkbox" checked={zoom} onChange={(e) => setZoom(e.target.checked)} />
                  <span>Zoom to the selected fix</span>
                </label>
              )}
              <label className="hw-check">
                <input type="checkbox" checked={showErr} onChange={(e) => setShowErr(e.target.checked)} />
                <span>Show each fix's error</span>
              </label>
            </div>
          </div>
        </div>

        <div className="hw-right">
          <nav className="hw-steps" aria-label="Steps">
            <ol>
              {STEPS.map((s, i) => (
                <li key={s.id}>
                  <button type="button" className={`hw-stepbtn${s.id === step ? ' on' : ''}${i < stepIndex ? ' past' : ''}`} aria-current={s.id === step ? 'step' : undefined} aria-label={`${s.title}`} onClick={() => goStep(s.id)}>
                    <span className="n">{i === 0 ? '▶' : i}</span>
                    <span className="l">{s.short}</span>
                  </button>
                </li>
              ))}
            </ol>
          </nav>
          {step === 'start' && <StartPanel onDrive={startDrive} driven={done} onNext={() => goStep('candidates')} />}
          {step === 'candidates' && <CandidatesPanel model={model} sel={selC} onSel={setSel} onK={setK} />}
          {step === 'transitions' && (
            <TransitionsPanel model={model} t={tPair} onSel={setSel} hover={hover} onHover={setHover} variant={variant} onVariant={setVariant} />
          )}
          {step === 'viterbi' && (
            <ViterbiPanel
              model={m}
              n={Math.min(n, 2 * m.fixes.length)}
              playing={running}
              onPlay={() => {
                if (running) return setPlaying(false);
                if (n >= 2 * T) setVn(0);
                setPlaying(true);
              }}
              onStep={(d) => {
                setPlaying(false);
                setVn(clamp(n + d, 0, 2 * T));
              }}
              onReset={() => {
                setPlaying(false);
                setVn(0);
              }}
              onEnd={() => {
                setPlaying(false);
                setVn(2 * T);
              }}
              sel={selC}
              onSel={setSel}
              showBaseline={showBase}
              showHmm={showHmm}
              onBaseline={setShowBase}
              onHmm={setShowHmm}
              reduced={reduced}
            />
          )}
          {step === 'repair' && (
            <RepairPanel model={model} matched={rep.matched} removed={removed} rep={repRes} before={before} after={after} progress={progress} onToggle={toggleRemoved} onMakeGap={makeGap} onRepair={doRepair} onReset={() => setRm({ owner: dec, set: EMPTY, progress: 0 })} />
          )}
          {step === 'twin' && (
            <TwinPanel model={model} info={{ fixes: twinFixes, focus: twinFocus, counts: twinCounts }} variant={variant} onVariant={setVariant} onUseProject={() => { setVariant('project'); if (gap > 3) setGap(3); }} onFocus={setTwinIdx} onSel={setSel} />
          )}
          <div className="hw-nextprev">
            <button type="button" className="hw-btn" disabled={stepIndex === 0} onClick={() => goStep(at(STEPS, stepIndex - 1).id)}>
              ‹ Previous step
            </button>
            <button type="button" className="hw-btn primary" disabled={stepIndex === STEPS.length - 1} onClick={() => goStep(at(STEPS, stepIndex + 1).id)}>
              Next step ›
            </button>
          </div>
        </div>
      </div>

      <Scoreboard
        sigma={sigma}
        gap={gap}
        k={k}
        variant={step === 'twin' && variant === 'points' ? 'project' : variant}
        run={{ nearest: accN, hmm: accH, nearestRoad: model.acc.nearest.anyDirection, hmmRoad: model.acc.hmm.anyDirection }}
        showAll={showAll || step === 'twin'}
        onShowAll={setShowAll}
        onSigma={setNoise}
      />
      <Differences />
      <p className="hw-foot">
        Everything here runs in your browser; nothing is sent anywhere. Method and caveats: <a href="https://github.com/Saatwik-V/PathSnap-MapMatching/blob/main/docs/10-explainer.md">docs/10-explainer.md</a>.
      </p>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {spoken}
      </div>
    </section>
  );
}
