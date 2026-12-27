import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MetricsPanel, TripHead } from '../src/components/MetricsPanel';
import { LayerLegend } from '../src/components/LayerLegend';
import { PipelineChart } from '../src/components/PipelineChart';
import { SummaryPanel } from '../src/components/SummaryPanel';
import { TripSelector } from '../src/components/TripSelector';
import { decodeTrip } from '../src/lib/decode';
import { decodeSummary } from '../src/lib/summary';
import { optionText } from '../src/lib/trips';
import type { TripIndexEntry } from '../src/lib/types';
import { DEFAULT_LAYERS } from '../src/map/palette';
import { readData, tinyTrip } from './helpers';

const entry = (over: Partial<TripIndexEntry> = {}): TripIndexEntry => ({
  id: '00000007',
  partition: 'student_test',
  counts_towards_accuracy_claims: true,
  has_prediction: true,
  n_points: 1354,
  hmm_accuracy: 0.9387,
  ...over,
});
const training: TripIndexEntry = { id: '00000061', partition: 'training', counts_towards_accuracy_claims: false, has_prediction: false, n_points: null };

describe('TripSelector', () => {
  const trips = [entry(), entry({ id: '00000052', n_points: 262, hmm_accuracy: 0.9733 }), training];

  it('is a labelled native select with the training trip in its own group', () => {
    render(<TripSelector trips={trips} value="00000007" onChange={() => {}} />);
    const select = screen.getByRole('combobox', { name: 'Trip' });
    expect(select).toHaveValue('00000007');
    expect(within(select).getByRole('group', { name: /^Student-test trips/ })).toBeInTheDocument();
    expect(within(select).getByRole('group', { name: /^Training example/ })).toBeInTheDocument();
  });
  it('shows no accuracy for the training trip', () => {
    expect(optionText(training)).toBe('00000061 (training example, not counted in accuracy)');
    expect(optionText(training)).not.toMatch(/%/);
    expect(optionText(entry())).toBe('00000007 (1,354 points, 93.9% strict accuracy)');
  });
  it('treats anything not counted as training even if the partition says otherwise', () => {
    expect(optionText(entry({ counts_towards_accuracy_claims: false }))).toMatch(/not counted/);
  });
  it('changes trip from the keyboard-reachable select and the step buttons', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<TripSelector trips={trips} value="00000007" onChange={onChange} />);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Trip' }), '00000052');
    expect(onChange).toHaveBeenLastCalledWith('00000052');
    await user.click(screen.getByRole('button', { name: 'Next trip' }));
    expect(onChange).toHaveBeenLastCalledWith('00000052');
    await user.click(screen.getByRole('button', { name: 'Previous trip' }));
    expect(onChange).toHaveBeenLastCalledWith('00000061'); // wraps round
    await user.tab();
    expect(screen.getByRole('combobox', { name: 'Trip' })).toHaveFocus(); // Tab order: previous, select, next
  });
});

describe('MetricsPanel', () => {
  it('shows every figure with the right unit for a full trip', () => {
    const trip = decodeTrip(readData('trips/00000007.json'));
    render(<MetricsPanel trip={trip} />);
    const acc = screen.getByText('Strict accuracy').closest('.ledger-row') as HTMLElement;
    expect(within(acc).getByText('93.9%')).toBeInTheDocument();
    const table = screen.getByRole('table');
    const rows = within(table).getAllByRole('row');
    expect(within(rows[1]!).getByText('Classifier alone')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('89.4%')).toBeInTheDocument(); // accuracy, a fraction
    expect(within(rows[1]!).getByText('82.3%')).toBeInTheDocument(); // continuity, already a percentage
    expect(within(rows[3]!).getByText('99.2%')).toBeInTheDocument();
    expect(screen.getByText('73.5%')).toBeInTheDocument();
    expect(screen.getByText('about 61 of 83 wrong points')).toBeInTheDocument();
    expect(screen.getByText(/connected is not correct/i)).toBeInTheDocument();
  });

  it('shows a dash with a spoken explanation for fields that are absent', () => {
    const trip = decodeTrip(tinyTrip({ metrics: { hmm_accuracy: 0.9 } }));
    render(<MetricsPanel trip={trip} />);
    const acc = screen.getByText('Strict accuracy').closest('.ledger-row') as HTMLElement;
    expect(within(acc).getByText('90.0%')).toBeInTheDocument();
    const dir = screen.getByText('Direction-agnostic accuracy').closest('.ledger-row') as HTMLElement;
    expect(within(dir).getByText('not in the data')).toBeInTheDocument();
    expect(screen.queryByText('NaN%')).toBeNull();
    expect(screen.queryByText('undefined')).toBeNull();
    // no twin sentence without the approximate count
    expect(screen.queryByText(/of \d+ wrong points/)).toBeNull();
  });

  it('says so when a counted trip has no metrics at all', () => {
    const trip = decodeTrip(tinyTrip({ metrics: {} }));
    render(<MetricsPanel trip={trip} />);
    expect(screen.getByText(/no accuracy figures for this trip/i)).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows no accuracy figure for the training trip', () => {
    const trip = decodeTrip(readData('trips/00000061.json'));
    const { container } = render(
      <>
        <TripHead trip={trip} />
        <MetricsPanel trip={trip} />
      </>,
    );
    expect(screen.getByText(/training example, not counted in accuracy/i, { selector: 'p.status' })).toBeInTheDocument();
    expect(screen.getByText(/no accuracy figure/i)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\d%/);
    expect(screen.getByText(/1,429 or 1,430 GPS points/)).toBeInTheDocument();
  });
});

describe('LayerLegend', () => {
  it('toggles layers and disables PathSnap layers when there is no route', async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    const training = decodeTrip(readData('trips/00000061.json'));
    render(<LayerLegend trip={training} flags={DEFAULT_LAYERS} onToggle={onToggle} />);
    expect(screen.getByRole('checkbox', { name: /PathSnap, reverse twin/ })).toBeDisabled();
    expect(screen.getByText('Road network (sampled)')).toBeInTheDocument(); // the sampled network is labelled
    await user.click(screen.getByRole('checkbox', { name: /GPS points/ }));
    expect(onToggle).toHaveBeenCalledWith('gps', false);
  });
  it('says the network is complete when it is not sampled', () => {
    const t = decodeTrip(readData('trips/00000052.json'));
    render(<LayerLegend trip={t} flags={DEFAULT_LAYERS} onToggle={() => {}} />);
    expect(screen.getByText('Road network')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /PathSnap, reverse twin/ })).toBeEnabled();
  });
});

describe('summary view', () => {
  const summary = decodeSummary(readData('summary.json'))!;
  it('writes the pipeline values out and states the caveats', () => {
    render(<SummaryPanel summary={{ status: 'ready', data: summary, error: null }} onOpenTrip={() => {}} onRetry={() => {}} />);
    const chart = screen.getByRole('img', { name: /Mean over ten student-test trips/ });
    expect(chart).toBeInTheDocument();
    const tables = screen.getAllByRole('table');
    expect(within(tables[0]!).getByText('86.3%')).toBeInTheDocument();
    expect(within(tables[0]!).getAllByText('88.9%')).toHaveLength(2); // HMM, and HMM plus repair: repair does not change accuracy
    expect(within(tables[0]!).getByText('99.0%')).toBeInTheDocument();
    expect(screen.getByText(/development result on 10 held-out trips/i)).toBeInTheDocument();
    expect(screen.getByText(/connected is not correct/i)).toBeInTheDocument();
    expect(screen.getByText('40.1%')).toBeInTheDocument();
  });
  it('lets a trip be opened from the table', async () => {
    const onOpen = vi.fn();
    render(<SummaryPanel summary={{ status: 'ready', data: summary, error: null }} onOpenTrip={onOpen} onRetry={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: '00000052' }));
    expect(onOpen).toHaveBeenCalledWith('00000052');
  });
  it('shows an error with a retry', async () => {
    const onRetry = vi.fn();
    render(<SummaryPanel summary={{ status: 'error', data: null, error: new Error('boom') }} onOpenTrip={() => {}} onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('could not be loaded');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });
  it('handles missing pipeline values in the chart', () => {
    render(
      <PipelineChart
        pipeline={{
          classifierAccuracyPct: 86.3,
          hmmAccuracyPct: null,
          repairAccuracyPct: null,
          classifierContinuityPct: null,
          hmmContinuityBeforePct: null,
          repairContinuityPct: 99,
          directionAgnosticAccuracyPct: null,
        }}
      />,
    );
    expect(screen.getAllByText('not in the data').length).toBeGreaterThan(0);
  });
});
