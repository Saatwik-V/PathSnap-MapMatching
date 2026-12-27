import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LayerChips } from '../src/components/LayerChips';
import { PipelineChart } from '../src/components/PipelineChart';
import { StageRail } from '../src/components/StageRail';
import { TripStrip } from '../src/components/TripStrip';
import { decodeTrip } from '../src/lib/decode';
import { stageRows } from '../src/lib/stages';
import { decodeStory } from '../src/lib/storyData';
import { decodeSummary } from '../src/lib/summary';
import type { TripIndexEntry } from '../src/lib/types';
import { DEFAULT_LAYERS } from '../src/map/palette';
import { readData } from './helpers';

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

describe('TripStrip', () => {
  const trips = [entry(), entry({ id: '00000052', n_points: 262, hmm_accuracy: 0.9733 }), training];
  const decoded = new Map([['00000052', decodeTrip(readData('trips/00000052.json'))]]);
  const get = (id: string) => decoded.get(id);

  it('shows one card per trip, with no accuracy figure for the training trip', () => {
    render(<TripStrip trips={trips} value="00000007" onPick={() => {}} getTrip={get} version={0} />);
    expect(screen.getAllByRole('button')).toHaveLength(3);
    const row = screen.getByRole('button', { name: /00000061/ });
    expect(row).toHaveAccessibleName(/training example, not counted/);
    expect(row.textContent).not.toMatch(/\d%/);
    expect(screen.getByRole('button', { name: /00000007/ })).toHaveAccessibleName(/93\.9% accuracy/);
  });
  it('marks the open trip and draws a route only for trips that have loaded', () => {
    const { container } = render(<TripStrip trips={trips} value="00000052" onPick={() => {}} getTrip={get} version={0} />);
    expect(screen.getByRole('button', { name: /00000052/ })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: /00000007/ })).not.toHaveAttribute('aria-current');
    expect(container.querySelectorAll('path.card-route')).toHaveLength(1);
    expect(container.querySelectorAll('rect.card-pending')).toHaveLength(2); // a placeholder keeps the card the same size until the trip loads
  });
  it('places each card by its coordinates and length from the index, before the trip itself has loaded', () => {
    const t = entry({ centre: [43.4434, 77.1995], truth_km: 22.14 });
    render(<TripStrip trips={[t]} value="00000007" onPick={() => {}} getTrip={() => undefined} version={0} />);
    const card = screen.getByRole('button', { name: /00000007/ });
    expect(card).toHaveTextContent('22.1 km');
    expect(card).toHaveTextContent('43.44\u00b0N 77.20\u00b0E');
    expect(card).toHaveAccessibleName(/22\.1 kilometres, near 43\.44/);
  });
  it('opens a trip from the keyboard', async () => {
    const onPick = vi.fn();
    const user = userEvent.setup();
    render(<TripStrip trips={trips} value="00000007" onPick={onPick} getTrip={get} version={0} />);
    await user.tab();
    await user.keyboard('{Tab}{Enter}');
    expect(onPick).toHaveBeenCalledWith('00000052');
  });
});

describe('StageRail', () => {
  const trip = decodeTrip(readData('trips/00000007.json'));
  const story = decodeStory(readData('story/00000007.json'), trip)!;
  it('lists the four stages with their accuracy and switches on a tap', async () => {
    const onPick = vi.fn();
    const user = userEvent.setup();
    render(<StageRail rows={stageRows(trip, story)} active="repair" onPick={onPick} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(4);
    expect(screen.getByRole('button', { name: /Classifier alone: 89\.4% right/ })).toBeInTheDocument();
    expect(buttons[3]).toHaveAttribute('aria-pressed', 'true');
    await user.click(buttons[1]!);
    expect(onPick).toHaveBeenCalledWith('classifier');
  });
  it('shows a dash, not a zero, for a stage without a figure', () => {
    const bare = decodeTrip(readData('trips/00000061.json'));
    render(<StageRail rows={stageRows(bare, null)} active="repair" onPick={() => {}} />);
    expect(screen.getAllByText('\u2014').length).toBeGreaterThan(0);
    expect(screen.queryByText('0.0%')).toBeNull();
  });
});

describe('LayerChips', () => {
  it('toggles layers and disables the PathSnap layers when there is no route', async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    const training = decodeTrip(readData('trips/00000061.json'));
    render(<LayerChips trip={training} flags={DEFAULT_LAYERS} onToggle={onToggle} />);
    expect(screen.getByRole('button', { name: 'PathSnap' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'GPS' }));
    expect(onToggle).toHaveBeenCalledWith('gps', false);
  });
  it('enables the route layers when the trip has a route', () => {
    const t = decodeTrip(readData('trips/00000052.json'));
    render(<LayerChips trip={t} flags={DEFAULT_LAYERS} onToggle={() => {}} />);
    expect(screen.getByRole('button', { name: 'Wrong side' })).toBeEnabled();
  });
});

describe('PipelineChart', () => {
  const summary = decodeSummary(readData('summary.json'))!;
  it('writes the pipeline values out', () => {
    render(<PipelineChart pipeline={summary.pipeline} />);
    const chart = screen.getByRole('img', { name: /Mean over ten student-test trips/ });
    expect(chart).toBeInTheDocument();
    const tables = screen.getAllByRole('table');
    expect(within(tables[0]!).getByText('86.3%')).toBeInTheDocument();
    expect(within(tables[0]!).getAllByText('88.9%')).toHaveLength(2); // HMM, and HMM plus repair: repair does not change accuracy
    expect(within(tables[0]!).getByText('99.0%')).toBeInTheDocument();
  });
  it('handles missing pipeline values', () => {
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
