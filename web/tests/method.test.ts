import { describe, expect, it } from 'vitest';
import { FUTURE, LIMITS, STAGES, TEAM } from '../src/lib/method';
import { decodeModels } from '../src/lib/models';
import { decodeSummary } from '../src/lib/summary';
import { readData } from './helpers';

const summary = decodeSummary(readData('summary.json'))!;
const models = decodeModels(readData('models.json'))!;
const text = (id: string) => {
  const s = STAGES.find((x) => x.id === id)!;
  return [s.does, ...s.params.map((p) => p.value), ...s.evidence.map((e) => e.text)].join(' ');
};

describe('method page figures match the saved data', () => {
  it('has the seven stages in order', () => {
    expect(STAGES.map((s) => s.id)).toEqual(['gps', 'candidates', 'features', 'classifier', 'hmm', 'repair', 'route']);
  });
  it('quotes the pipeline numbers from summary.json', () => {
    expect(summary.pipeline.classifierAccuracyPct!.toFixed(1)).toBe('86.3');
    expect(summary.pipeline.hmmAccuracyPct!.toFixed(1)).toBe('88.9');
    expect(summary.pipeline.repairContinuityPct!.toFixed(1)).toBe('99.0');
    expect(text('hmm')).toContain('86.3% for the classifier alone to 88.9%');
    expect(text('repair')).toContain('99.0%');
    expect(text('repair')).toContain(String(summary.gapsRepaired!.toLocaleString('en-US')));
    expect(text('repair')).toContain(String(summary.gapsUnrepairable));
  });
  it('quotes the classifier comparison from models.json', () => {
    expect(models.histgbGapToBest!.toFixed(4)).toBe('0.0044');
    expect(Math.round(models.mlpToHistgbRatio!)).toBe(19);
    expect(text('classifier')).toContain('0.0044');
    expect(text('classifier')).toContain('about 19 times');
    expect(models.tuning!.untunedCv!.toFixed(4)).toBe('0.7908');
    expect(models.tuning!.tunedCv!.toFixed(4)).toBe('0.7970');
    expect(text('classifier')).toContain('0.7908 to 0.7970');
    expect(text('classifier')).toContain('84.88% to 84.99%');
  });
  it('quotes the HMM settings and the flat grid', () => {
    expect(models.hmm!.chosen).toEqual({ sigma: 25, beta: 50 });
    const accs = models.hmm!.cells.map((c) => c.accuracy!);
    expect(Math.min(...accs).toFixed(3)).toBe('0.869');
    expect(Math.max(...accs).toFixed(3)).toBe('0.889');
    expect(text('hmm')).toContain('86.9% to 88.9%');
  });
  it('quotes the twin share', () => {
    expect(Math.round(summary.pooledTwinShare! * 100)).toBe(40);
    expect(text('route')).toContain('about 40%');
  });
});

describe('who built what', () => {
  it('names the four people and gives Saatwik exactly the documented parts', () => {
    expect(TEAM.map((t) => t.who)).toEqual(['Saatwik', 'Vikas Jadar', 'Vikas Aihole', 'Uttam']);
    expect(TEAM[0]!.did).toBe('ML architecture, model comparison and tuning, and the HMM and Viterbi decoder.');
  });
  it('has limits and future work, and says the site does not match new trips', () => {
    expect(LIMITS.length).toBeGreaterThanOrEqual(5);
    expect(LIMITS.join(' ')).toMatch(/cannot match a new trip/);
    expect(FUTURE[0]).toMatch(/Direction-aware decoding/);
  });
  it('gives every evidence line a repository document as its source', () => {
    for (const s of STAGES) for (const e of s.evidence) expect(e.source).toMatch(/^(docs|results)\/.+\.md$/);
  });
});
