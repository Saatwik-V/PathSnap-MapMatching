import { BEATS, LAST_BEAT, beatProgress, type StoryState } from '../lib/story';

interface Props {
  state: StoryState;
  onBack: () => void;
  onNext: () => void;
  onToggle: () => void;
  onSkip: () => void;
  onGoto: (beat: number) => void;
  /** the guide is offered at the last beat */
  onGuide: () => void;
  reduced: boolean;
}

/** The story's caption, a rail with one segment per beat, and Back, Pause, Next and Skip. It sits at the bottom of the map and never covers the middle. */
export function StoryBar({ state, onBack, onNext, onToggle, onSkip, onGoto, onGuide, reduced }: Props) {
  const beat = BEATS[state.beat] ?? BEATS[0]!;
  const last = state.beat === LAST_BEAT;
  const p = beatProgress(state);
  return (
    <section className="story" role="region" aria-label="The story" data-beat={beat.id}>
      <p className="story-caption" aria-live="polite">
        {beat.caption}
      </p>
      <ol className="story-rail">
        {BEATS.map((b, i) => (
          <li key={b.id}>
            <button
              type="button"
              className="story-seg"
              aria-label={`Part ${i + 1} of ${BEATS.length}: ${b.caption}`}
              aria-current={i === state.beat ? 'step' : undefined}
              onClick={() => onGoto(i)}
            >
              <span className="story-fill" style={{ transform: `scaleX(${i < state.beat ? 1 : i === state.beat ? (last ? 1 : p) : 0})` }} />
            </button>
          </li>
        ))}
      </ol>
      <div className="story-keys">
        <button type="button" className="story-btn" onClick={onBack} aria-label="Back">
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
            <path d="M3 2h2v12H3zM14 2v12L6 8z" fill="currentColor" />
          </svg>
        </button>
        {!reduced && !last && (
          <button type="button" className="story-btn" onClick={onToggle} aria-label={state.paused ? 'Resume the story' : 'Pause the story'}>
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
              <path d={state.paused ? 'M4 2l10 6-10 6z' : 'M3 2h4v12H3zM9 2h4v12H9z'} fill="currentColor" />
            </svg>
          </button>
        )}
        {!last && (
          <button type="button" className="story-btn story-next" onClick={onNext}>
            Next
          </button>
        )}
        {last && (
          <button type="button" className="story-btn story-next" onClick={onGuide}>
            Show me around
          </button>
        )}
        <button type="button" className="story-btn story-skip" onClick={onSkip}>
          {last ? 'Start exploring' : 'Skip story'}
        </button>
      </div>
    </section>
  );
}
