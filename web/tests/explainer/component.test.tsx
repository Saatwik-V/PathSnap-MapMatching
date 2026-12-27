import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import HowItWorks from '../../src/explainer';

const fixCount = (c: HTMLElement) => c.querySelectorAll('.hw-fix').length;
const readout = () => screen.getByText('HMM', { selector: '.hw-meter-l' }).parentElement?.querySelector('b')?.textContent;

afterEach(() => vi.useRealTimers());

describe('HowItWorks', () => {
  it('shows the toy label and a clear start state with no fixes yet', () => {
    const { container } = render(<HowItWorks />);
    expect(screen.getByText(/Toy network, not a real map\./)).toBeInTheDocument();
    expect(screen.getByText(/The method is the same family as the real pipeline\./)).toBeInTheDocument();
    expect(screen.getByText('Start here')).toBeInTheDocument();
    expect(fixCount(container)).toBe(0);
    expect(readout()).toBe('–');
  });

  it('reveals every fix at once on request, and the readouts fill in', async () => {
    const { container } = render(<HowItWorks />);
    await userEvent.click(screen.getByRole('button', { name: 'or show every fix at once' }));
    expect(fixCount(container)).toBeGreaterThan(20);
    expect(screen.queryByText('Start here')).toBeNull();
    expect(readout()).toMatch(/^\d+%$/);
  });

  it('releases fixes one by one while the car drives', () => {
    vi.useFakeTimers();
    const { container } = render(<HowItWorks />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Drive the car' })[0] as HTMLElement);
    act(() => void vi.advanceTimersByTime(1500));
    const part = fixCount(container);
    expect(part).toBeGreaterThan(0);
    act(() => void vi.advanceTimersByTime(30000));
    expect(fixCount(container)).toBeGreaterThan(part);
    expect(screen.getAllByRole('button', { name: 'Drive again' }).length).toBeGreaterThan(0);
  });

  it('noise slider: the HMM beats the nearest road at 15 m, and both fall apart at 100 m', async () => {
    render(<HowItWorks />);
    await userEvent.click(screen.getByRole('button', { name: 'or show every fix at once' }));
    const noise = screen.getByRole('slider', { name: 'GPS noise (sigma)' });
    fireEvent.change(noise, { target: { value: '0' } });
    expect(noise).toHaveAttribute('aria-valuetext', 'none');
    expect(readout()).toBe('100%');
    fireEvent.change(noise, { target: { value: '15' } });
    const nearest = Number(screen.getByText('Nearest road', { selector: '.hw-meter-l' }).parentElement?.querySelector('b')?.textContent?.replace('%', ''));
    const hmm = Number(readout()?.replace('%', ''));
    expect(hmm).toBeGreaterThan(nearest + 20);
    fireEvent.change(noise, { target: { value: '100' } });
    expect(Number(readout()?.replace('%', ''))).toBeLessThan(60);
    expect(screen.getByText(/Both fail/)).toBeInTheDocument();
  });

  it('sampling slider changes the number of fixes, and the seed is reproducible', async () => {
    const { container } = render(<HowItWorks />);
    await userEvent.click(screen.getByRole('button', { name: 'or show every fix at once' }));
    const before = fixCount(container);
    fireEvent.change(screen.getByRole('slider', { name: 'Sampling gap' }), { target: { value: '8' } });
    expect(fixCount(container)).toBeLessThan(before);
    const dots = () => Array.from(container.querySelectorAll('.hw-dot')).map((d) => d.getAttribute('cx')).join();
    const a = dots();
    await userEvent.click(screen.getByRole('button', { name: 'Re-roll' }));
    expect(dots()).not.toBe(a);
    fireEvent.change(screen.getByLabelText('Seed'), { target: { value: '2027' } });
    expect(dots()).toBe(a);
  });

  it('moves through the steps and shows each step title', async () => {
    render(<HowItWorks />);
    const nav = screen.getByRole('navigation', { name: 'Steps' });
    for (const [name, heading] of [
      ['Step 1: Candidates', /Candidates: which roads/],
      ['Step 2: Transitions', /Transitions: can the car/],
      ['Step 3: Viterbi', /Viterbi: the best whole path/],
      ['Step 4: Repair', /Repair: join the gaps/],
      ['Step 5: The direction twin', /The direction twin/],
    ] as const) {
      await userEvent.click(within(nav).getByRole('button', { name }));
      expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument();
      expect(within(nav).getByRole('button', { name })).toHaveAttribute('aria-current', 'step');
    }
    expect(screen.getByRole('button', { name: /Next step/ })).toBeDisabled();
  });

  it('step 1: lists K candidates for the picked fix and K can be changed', async () => {
    render(<HowItWorks />);
    await userEvent.click(screen.getByRole('button', { name: 'Step 1: Candidates' }));
    const rows = () => within(screen.getByRole('table', { name: /Candidates for fix/ })).getAllByRole('row').length - 1;
    expect(rows()).toBe(6);
    await userEvent.click(screen.getByRole('button', { name: 'More candidates' }));
    expect(rows()).toBe(7);
    fireEvent.change(screen.getByRole('slider', { name: 'Fix' }), { target: { value: '3' } });
    expect(screen.getByRole('slider', { name: 'Fix' })).toHaveAttribute('aria-valuetext', 'fix 4 of 31');
  });

  it('step 2: lists transitions and can switch the route-distance measure', async () => {
    render(<HowItWorks />);
    await userEvent.click(screen.getByRole('button', { name: 'Step 2: Transitions' }));
    expect(screen.getByText(/thicker means a higher score/)).toBeInTheDocument();
    expect(screen.getAllByRole('row').length).toBeGreaterThan(5);
    await userEvent.click(screen.getByRole('radio', { name: /end of road to start of next/ }));
    expect(screen.getByText(/Decoder: end of one road to start of the next/)).toBeInTheDocument();
  });

  it('step 3: step, play, pause and reset drive the trellis', async () => {
    vi.useFakeTimers();
    render(<HowItWorks />);
    fireEvent.click(screen.getByRole('button', { name: 'Step 3: Viterbi' }));
    const phase = () => document.querySelector('.hw-phase')?.textContent ?? '';
    expect(phase()).toContain('Ready');
    fireEvent.click(screen.getByRole('button', { name: 'Step forward' }));
    expect(phase()).toContain('Forward pass: column 1 of');
    fireEvent.click(screen.getByRole('button', { name: 'Step back' }));
    expect(phase()).toContain('Ready');
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    act(() => void vi.advanceTimersByTime(600));
    expect(phase()).toContain('Forward pass');
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    const frozen = phase();
    act(() => void vi.advanceTimersByTime(2000));
    expect(phase()).toBe(frozen);
    fireEvent.click(screen.getByRole('button', { name: 'Skip to end' }));
    expect(phase()).toContain('Done');
    expect(document.querySelectorAll('.hw-node.lit').length).toBeGreaterThan(20);
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(phase()).toContain('Ready');
    expect(document.querySelectorAll('.hw-node.lit').length).toBe(0);
  });

  it('step 4: taking a road out makes a gap and repair bridges it', async () => {
    vi.useFakeTimers();
    render(<HowItWorks />);
    fireEvent.click(screen.getByRole('button', { name: 'Step 4: Repair' }));
    expect(screen.getByText(/already connected here/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Make a gap for me' }));
    expect(screen.getByRole('button', { name: 'Repair 1 gap' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Repair 1 gap' }));
    act(() => void vi.advanceTimersByTime(1000));
    expect(screen.getByText(/shortest-path bridges/)).toBeInTheDocument();
    expect(document.querySelector('.hw-bridge')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Put all back' }));
    expect(screen.getByText(/already connected here/)).toBeInTheDocument();
  });

  it('step 5: says the project has no direction-aware decoding, and the what-if cuts twin errors', async () => {
    render(<HowItWorks />);
    await userEvent.click(screen.getByRole('button', { name: 'Step 5: The direction twin' }));
    expect(screen.getByText(/never built or tested/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: "Use the project's route distance" }));
    const stat = (label: string) => Number(screen.getByText(label).parentElement?.querySelector('dd')?.textContent?.split(' ')[0]);
    expect(stat('Twin errors without')).toBeGreaterThan(stat('Twin errors with'));
    await userEvent.click(screen.getByRole('radio', { name: /^With\s*what-if/ }));
    expect(screen.getByText(/Decoder: the project's distance plus a direction term/)).toBeInTheDocument();
  });

  it('scoreboard draws both lines and a numbers table', async () => {
    render(<HowItWorks />);
    await act(async () => void (await new Promise((r) => setTimeout(r, 1500))));
    const chart = document.querySelector('.hw-chart');
    expect(chart?.querySelectorAll('.hw-line').length).toBe(2);
    expect(chart?.querySelector('.hw-mark')).not.toBeNull();
    expect(screen.getByText('Show the numbers as a table')).toBeInTheDocument();
  }, 15000);

  it('is themeable: dark theme sets the attribute, and the live region exists', () => {
    const { container } = render(<HowItWorks theme="dark" />);
    expect(container.querySelector('.hw')).toHaveAttribute('data-theme', 'dark');
    expect(document.querySelector('[role="status"][aria-live="polite"]')).not.toBeNull();
  });
});

describe('reduced motion', () => {
  it('has no autoplay and reveals fixes instantly instead of animating the car', async () => {
    const mq = { matches: true, addEventListener: () => {}, removeEventListener: () => {} };
    vi.stubGlobal('matchMedia', () => mq);
    const { container } = render(<HowItWorks />);
    expect(fixCount(container)).toBe(0);
    await userEvent.click(screen.getAllByRole('button', { name: 'Show the fixes' })[0] as HTMLElement);
    expect(fixCount(container)).toBeGreaterThan(20);
    expect(container.querySelector('.hw-car')).toBeNull();
    vi.unstubAllGlobals();
  });
});
