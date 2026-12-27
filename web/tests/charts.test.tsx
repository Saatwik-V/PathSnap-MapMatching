import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { HmmGrid } from '../src/components/charts/HmmGrid';
import { ModelTable } from '../src/components/charts/ModelTable';
import { TripDumbbell } from '../src/components/charts/TripDumbbell';
import { TwinShare } from '../src/components/charts/TwinShare';
import { marksFor } from '../src/lib/dumbbell';
import { decodeModels } from '../src/lib/models';
import { decodeSummary } from '../src/lib/summary';
import type { SummaryTripRow } from '../src/lib/types';
import { readData } from './helpers';

const summary = decodeSummary(readData('summary.json'))!;
const models = decodeModels(readData('models.json'))!;

const row = (over: Partial<SummaryTripRow> = {}): SummaryTripRow => ({
  id: '00000007',
  classifierContinuityPct: 82.3,
  hmmContinuityBeforePct: 98.4,
  partition: 'student_test',
  hasGeometry: true,
  nPoints: 1354,
  hmmAccuracy: 0.939,
  classifierAccuracy: 0.894,
  continuityPct: 99.2,
  wrongReverseTwinShare: 0.73,
  ...over,
});

describe('marksFor', () => {
  it('gives two marks for accuracy and three for continuity, on a 0..100 scale', () => {
    expect(marksFor(row(), 'accuracy').map((m) => m.key)).toEqual(['clf', 'rep']);
    expect(marksFor(row(), 'accuracy')[1]!.value).toBeCloseTo(93.9, 6);
    expect(marksFor(row(), 'continuity').map((m) => m.value)).toEqual([82.3, 98.4, 99.2]);
  });
  it('keeps a missing stage as null with an absent label, never as zero', () => {
    const m = marksFor(row({ classifierAccuracy: null, hmmContinuityBeforePct: null }), 'continuity');
    expect(m[1]!.value).toBeNull();
    expect(m[1]!.shown).toBe('\u2014');
    expect(marksFor(row({ classifierAccuracy: null }), 'accuracy')[0]!.value).toBeNull();
  });
});

describe('TripDumbbell', () => {
  it('has one button per trip that says every number and opens the trip', async () => {
    const onOpen = vi.fn();
    render(<TripDumbbell rows={[row(), row({ id: '00000052' })]} metric="continuity" onOpen={onOpen} />);
    const b = screen.getByRole('button', { name: /Trip 00000007: Classifier alone 82.3%, HMM 98.4%, HMM plus repair 99.2%/ });
    await userEvent.click(b);
    expect(onOpen).toHaveBeenCalledWith('00000007');
    b.focus();
    await userEvent.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledTimes(2);
  });
  it('says a stage is not in the data and draws no mark for it', () => {
    const { container } = render(<TripDumbbell rows={[row({ classifierContinuityPct: null })]} metric="continuity" onOpen={() => {}} />);
    expect(screen.getByRole('button', { name: /Classifier alone not in the data/ })).toBeInTheDocument();
    expect(container.querySelectorAll('.drow .mk')).toHaveLength(2);
  });
  it('renders with no rows and states the scale does not start at zero', () => {
    render(<TripDumbbell rows={[]} metric="accuracy" onOpen={() => {}} />);
    expect(screen.getByText(/not from zero/)).toBeInTheDocument();
  });
});

describe('TwinShare', () => {
  it('shows the pooled figure and skips trips with no share', () => {
    const rows = summary.rows.map((r, i) => (i === 0 ? { ...r, wrongReverseTwinShare: null } : r));
    render(<TwinShare summary={{ ...summary, rows }} onOpen={() => {}} />);
    expect(screen.getAllByText(/40\.1%/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: new RegExp(`Trip ${summary.rows[0]!.id}:`) })).toBeNull();
  });
  it('omits the pooled bar when the counts are absent', () => {
    const { container } = render(<TwinShare summary={{ ...summary, pooledWrongPoints: null }} onOpen={() => {}} />);
    expect(container.querySelector('.split-bar')).toBeNull();
  });
});

describe('decodeModels', () => {
  it('reads the saved file: five families, grid and tuning', () => {
    expect(models.models).toHaveLength(5);
    expect(models.histgbGapToBest).toBeCloseTo(0.0044, 4);
    expect(models.hmm?.cells).toHaveLength(20);
    expect(models.hmm?.chosen).toEqual({ sigma: 25, beta: 50 });
    expect(models.tuning?.tunedTop1).toBeCloseTo(0.8499, 4);
  });
  it('returns null with no model list and tolerates missing sections', () => {
    expect(decodeModels(null)).toBeNull();
    expect(decodeModels({ models: [] })).toBeNull();
    const d = decodeModels({ models: [{ name: 'X' }, 7, { family: 'no name' }] })!;
    expect(d.models).toHaveLength(1);
    expect(d.models[0]!.cvMacroF1).toBeNull();
    expect(d.hmm).toBeNull();
    expect(d.tuning).toBeNull();
    expect(d.top1Range).toBeNull();
  });
});

describe('ModelTable and HmmGrid', () => {
  it('names the two scopes and every family', () => {
    render(<ModelTable models={models} />);
    for (const m of models.models) expect(screen.getAllByText(m.name).length).toBeGreaterThan(0);
  });
  it('renders absent numbers as a dash, not zero', () => {
    const bare = decodeModels({ models: [{ name: 'Only a name' }] })!;
    const { container } = render(<ModelTable models={bare} />);
    expect(container.textContent).toContain('\u2014');
    expect(container.textContent).not.toMatch(/0\.0000/);
  });
  it('marks the chosen grid cell in words and shows every number', () => {
    render(<HmmGrid grid={models.hmm!} />);
    expect(screen.getByText('chosen')).toBeInTheDocument();
    expect(screen.getAllByRole('cell')).toHaveLength(20);
  });
});
