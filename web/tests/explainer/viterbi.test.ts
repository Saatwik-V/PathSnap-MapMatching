import { describe, expect, it } from 'vitest';
import { continuityPct, GraphIndex, mixSeed, mulberry32, repairRoute, standardNormals, TOY_NETWORK as net, viterbi } from '../../src/lib/hmm';
import { directionFactor, emissionProb, MIN_PROB, transitionProb } from '../../src/lib/hmm/model';

describe('prng', () => {
  it('repeats for a seed and differs between seeds', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    expect(mulberry32(1)()).not.toBe(mulberry32(2)());
    expect(Array.from(standardNormals(9, 6))).toEqual(Array.from(standardNormals(9, 6)));
  });
  it('makes roughly standard normals', () => {
    const z = standardNormals(3, 20000);
    const mean = z.reduce((s, v) => s + v, 0) / z.length;
    const sd = Math.sqrt(z.reduce((s, v) => s + (v - mean) ** 2, 0) / z.length);
    expect(Math.abs(mean)).toBeLessThan(0.03);
    expect(sd).toBeCloseTo(1, 1);
    expect(mixSeed(1, 2)).not.toBe(mixSeed(2, 1));
  });
});

describe('emission, transition, direction', () => {
  it('emission is the Gaussian distance term, floored', () => {
    expect(emissionProb(0, 25)).toBe(1);
    expect(emissionProb(25, 25)).toBeCloseTo(Math.exp(-0.5), 12);
    expect(emissionProb(50, 25)).toBeCloseTo(Math.exp(-2), 12);
    expect(emissionProb(10_000, 25)).toBe(MIN_PROB);
  });
  it('transition rewards a route distance close to the straight-line distance', () => {
    expect(transitionProb(80, 80, 50)).toBe(1);
    expect(transitionProb(0, 50, 50)).toBeCloseTo(Math.exp(-1), 12);
    expect(transitionProb(130, 80, 50)).toBeCloseTo(Math.exp(-1), 12);
    expect(transitionProb(Infinity, 20, 50)).toBe(MIN_PROB);
    expect(transitionProb(1e6, 0, 50)).toBe(MIN_PROB);
  });
  it('direction factor is 1 along the motion, small against it, and off when barely moving', () => {
    expect(directionFactor(0, 10, 0)).toBeCloseTo(1, 12);
    expect(directionFactor(Math.PI, 10, 0)).toBeCloseTo(Math.exp(-4), 12);
    expect(directionFactor(Math.PI / 2, 10, 0)).toBeCloseTo(Math.exp(-2), 12);
    expect(directionFactor(Math.PI, 1, 0)).toBe(1);
  });
});

describe('viterbi', () => {
  // Two states, three fixes. Emission probabilities and a sticky transition (stay 0.8, switch 0.2).
  const em = [[0.6, 0.4], [0.1, 0.9], [0.7, 0.3]];
  const tr = (i: number, j: number) => (i === j ? 0.8 : 0.2);
  const logEm = em.map((r) => r.map(Math.log));
  const r = viterbi(logEm, (_t, i, j) => Math.log(tr(i, j)));

  it('matches the hand-computed table', () => {
    // delta1 = [max(.6*.8, .4*.2)*.1, max(.6*.2, .4*.8)*.9] = [.048, .288]
    // delta2 = [max(.048*.8, .288*.2)*.7, max(.048*.2, .288*.8)*.3] = [.04032, .06912]
    const p = r.delta.map((row) => row.map(Math.exp));
    expect(p[0]).toEqual([0.6, 0.4].map((v) => expect.closeTo(v, 12)));
    expect(p[1]).toEqual([0.048, 0.288].map((v) => expect.closeTo(v, 12)));
    expect(p[2]).toEqual([0.04032, 0.06912].map((v) => expect.closeTo(v, 12)));
    expect(r.psi).toEqual([[-1, -1], [0, 1], [1, 1]]);
  });
  it('backtracks to the best path and reports its probability', () => {
    expect(r.path).toEqual([1, 1, 1]);
    expect(Math.exp(r.logProb)).toBeCloseTo(0.06912, 12);
  });
  it('equals brute-force enumeration on random small problems', () => {
    const rnd = mulberry32(11);
    for (let trial = 0; trial < 8; trial++) {
      const T = 4;
      const S = 3;
      const e = Array.from({ length: T }, () => Array.from({ length: S }, () => 0.05 + rnd()));
      const m = Array.from({ length: T }, () => Array.from({ length: S }, () => Array.from({ length: S }, () => 0.05 + rnd())));
      const res = viterbi(e.map((row) => row.map(Math.log)), (t, i, j) => Math.log((m[t] as number[][])[i]?.[j] as number));
      let best = -Infinity;
      let bestPath: number[] = [];
      for (let code = 0; code < S ** T; code++) {
        const path = Array.from({ length: T }, (_, t) => Math.floor(code / S ** t) % S);
        let lp = Math.log((e[0] as number[])[path[0] as number] as number);
        for (let t = 1; t < T; t++) lp += Math.log((m[t] as number[][])[path[t - 1] as number]?.[path[t] as number] as number) + Math.log((e[t] as number[])[path[t] as number] as number);
        if (lp > best) {
          best = lp;
          bestPath = path;
        }
      }
      expect(res.path).toEqual(bestPath);
      expect(res.logProb).toBeCloseTo(best, 10);
    }
  });
  it('handles a single fix and refuses none', () => {
    expect(viterbi([[Math.log(0.2), Math.log(0.8)]], () => 0).path).toEqual([1]);
    expect(() => viterbi([], () => 0)).toThrow();
  });
});

describe('connectivity repair', () => {
  const g = new GraphIndex(net);
  const route = net.route;

  it('leaves a connected sequence alone and drops repeats', () => {
    const seq = [route[0] as number, route[0] as number, route[1] as number, route[2] as number];
    const r = repairRoute(seq, g);
    expect(r.sequence).toEqual(route.slice(0, 3));
    expect(r.matched).toEqual(route.slice(0, 3));
    expect(r.nRepaired + r.nUnrepairable).toBe(0);
    expect(continuityPct(r.sequence, net)).toBe(100);
  });
  it('splices the shortest path into a one-road hole', () => {
    const seq = [route[0] as number, route[2] as number];
    expect(continuityPct(seq, net)).toBe(0);
    const r = repairRoute(seq, g);
    expect(r.sequence).toEqual(route.slice(0, 3));
    expect(r.nRepaired).toBe(1);
    expect(r.gaps[0]?.bridge).toEqual([route[1]]);
    expect(continuityPct(r.sequence, net)).toBe(100);
  });
  it('leaves a gap beyond 400 m as it is and counts it', () => {
    const seq = [route[0] as number, route[route.length - 1] as number];
    const r = repairRoute(seq, g);
    expect(r.sequence).toEqual(seq);
    expect(r.nUnrepairable).toBe(1);
    expect(r.gaps[0]?.bridge).toBeNull();
  });
  it('never changes which arcs were matched', () => {
    const seq = [route[0] as number, route[4] as number, route[8] as number];
    const r = repairRoute(seq, g);
    expect(r.matched).toEqual(seq);
    expect(r.sequence.filter((a) => seq.includes(a))).toEqual(seq);
  });
  it('handles empty and single-arc sequences', () => {
    expect(repairRoute([], g).sequence).toEqual([]);
    expect(repairRoute([route[0] as number], g).sequence).toEqual([route[0]]);
    expect(continuityPct([route[0] as number], net)).toBe(100);
  });
});
