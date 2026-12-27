import { describe, expect, it } from 'vitest';
import { decodeSummary } from '../src/lib/summary';
import { readData } from './helpers';

describe('decodeSummary', () => {
  it('reads the saved summary', () => {
    const s = decodeSummary(readData('summary.json'))!;
    expect(s.nTrips).toBe(10);
    expect(s.pipeline.classifierAccuracyPct).toBeCloseTo(86.3226, 3);
    expect(s.pipeline.hmmAccuracyPct).toBeCloseTo(88.8586, 3);
    expect(s.pipeline.repairContinuityPct).toBeCloseTo(99.0058, 3);
    expect(s.pooledWrongPoints).toBe(2393);
    expect(s.pooledTwinShare).toBeCloseTo(0.4012, 4);
    expect(s.gapsRepaired).toBe(1639);
    expect(s.gapsUnrepairable).toBe(64);
    expect(s.rows).toHaveLength(10);
    expect(s.rows.every((r) => r.partition === 'student_test')).toBe(true);
    expect(s.evaluator?.meanAccuracyPct).toBeCloseTo(86.319, 2);
  });
  it('tolerates missing sections', () => {
    const s = decodeSummary({ student_test: {} })!;
    expect(s.pipeline.hmmAccuracyPct).toBeNull();
    expect(s.rows).toEqual([]);
    expect(s.evaluator).toBeNull();
  });
  it('returns null for an unusable shape', () => {
    expect(decodeSummary(null)).toBeNull();
    expect(decodeSummary({})).toBeNull();
  });
});
