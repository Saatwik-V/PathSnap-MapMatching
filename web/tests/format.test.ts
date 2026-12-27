import { describe, expect, it } from 'vitest';
import { ABSENT, fmtCoord, fmtCount, fmtDistance, fmtMetres, fmtSpeed, fmtFraction, fmtMetric, fmtPercentValue, fmtSeconds, ordinalEvery, unitOf } from '../src/lib/format';

describe('fractions versus percentages', () => {
  it('shows an accuracy fraction as a percentage', () => {
    expect(fmtFraction(0.9733)).toBe('97.3%');
    expect(fmtFraction(0.8953256092688774)).toBe('89.5%');
    expect(fmtFraction(1)).toBe('100.0%');
    expect(fmtFraction(0)).toBe('0.0%');
  });
  it('leaves a value that is already a percentage alone', () => {
    expect(fmtPercentValue(99.0058)).toBe('99.0%');
    expect(fmtPercentValue(76.8196)).toBe('76.8%');
    expect(fmtPercentValue(100)).toBe('100.0%');
  });
  it('refuses the wrong unit instead of printing nonsense', () => {
    expect(fmtFraction(97.3)).toBe(ABSENT); // a percentage given to the fraction formatter
    expect(fmtPercentValue(120)).toBe(ABSENT);
    expect(fmtFraction(-0.1)).toBe(ABSENT);
  });
  it('treats missing values as absent', () => {
    for (const v of [undefined, null, Number.NaN, Infinity]) {
      expect(fmtFraction(v)).toBe(ABSENT);
      expect(fmtPercentValue(v)).toBe(ABSENT);
      expect(fmtCount(v)).toBe(ABSENT);
      expect(fmtSeconds(v)).toBe(ABSENT);
    }
  });
});

describe('unitOf follows the SCHEMA.md naming rule', () => {
  it.each([
    ['hmm_accuracy', 'fraction'],
    ['classifier_only_accuracy', 'fraction'],
    ['direction_agnostic_accuracy', 'fraction'],
    ['wrong_reverse_twin_share', 'fraction'],
    ['no_true_candidate_share', 'fraction'],
    ['classifier_only_continuity_pct', 'percent'],
    ['hmm_continuity_pct_before_repair', 'percent'],
    ['hmm_continuity_pct_after_repair', 'percent'],
    ['gaps_repaired', 'count'],
    ['wrong_points', 'count'],
    ['longest_wrong_run', 'count'],
  ])('%s is a %s', (field, unit) => {
    expect(unitOf(field)).toBe(unit);
  });
  it('formats through the field name', () => {
    expect(fmtMetric('hmm_accuracy', 0.9387)).toBe('93.9%');
    expect(fmtMetric('hmm_continuity_pct_after_repair', 99.1597)).toBe('99.2%');
    expect(fmtMetric('wrong_points', 2393)).toBe('2,393');
    expect(fmtMetric('hmm_accuracy', undefined)).toBe(ABSENT);
  });
});

describe('other formatters', () => {
  it('groups thousands', () => {
    expect(fmtCount(19160)).toBe('19,160');
    expect(fmtCount(0)).toBe('0');
  });
  it('writes durations', () => {
    expect(fmtSeconds(45)).toBe('45 s');
    expect(fmtSeconds(1352)).toBe('22 min 32 s');
    expect(fmtSeconds(3700)).toBe('1 h 1 min');
  });
  it('names the sampling step', () => {
    expect(ordinalEvery(1)).toBe('every point');
    expect(ordinalEvery(2)).toBe('every 2nd point');
    expect(ordinalEvery(3)).toBe('every 3rd point');
    expect(ordinalEvery(5)).toBe('every 5th point');
    expect(ordinalEvery(11)).toBe('every 11th point');
    expect(ordinalEvery(null)).toBe('every point');
  });
});

describe('replay readout formats', () => {
  it('shows distance in metres below a kilometre and kilometres above', () => {
    expect(fmtDistance(820)).toBe('820 m');
    expect(fmtDistance(3210)).toBe('3.21 km');
    expect(fmtDistance(-1)).toBe('\u2014');
    expect(fmtDistance(null)).toBe('\u2014');
  });
  it('converts metres per second to km/h', () => {
    expect(fmtSpeed(10)).toBe('36 km/h');
    expect(fmtSpeed(NaN)).toBe('\u2014');
  });
  it('shows snap distances to one decimal', () => {
    expect(fmtMetres(6.24)).toBe('6.2 m');
    expect(fmtMetres(undefined)).toBe('\u2014');
  });
  it('writes a coordinate pair with hemispheres, and a dash when it is missing', () => {
    expect(fmtCoord([56.1669, 54.6051])).toBe('56.17\u00b0N 54.61\u00b0E');
    expect(fmtCoord([44.8548, -93.3862])).toBe('44.85\u00b0N 93.39\u00b0W');
    expect(fmtCoord([-33.9, 18.4])).toBe('33.90\u00b0S 18.40\u00b0E');
    expect(fmtCoord(undefined)).toBe('\u2014');
  });
});
