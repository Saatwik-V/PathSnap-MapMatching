import { VIEW_TITLES, formatRoute, type Route, type View } from '../lib/router';
import { REPO_URL } from '../lib/content';
import type { Theme } from '../lib/theme';
import { describeHealth, type HealthState } from '../lib/health';

interface Props {
  route: Route;
  theme: Theme;
  onToggleTheme: () => void;
  health: HealthState;
  onGuide: () => void;
}

const VIEWS: View[] = ['replay', 'compare', 'how', 'method', 'system'];

function Mark() {
  return (
    <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true" focusable="false">
      <path d="M4 24 L12 16 L18 20 L28 8" fill="none" stroke="var(--c-truth-solid)" strokeOpacity=".45" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M4 24 L12 16 L18 20 L28 8" fill="none" stroke="var(--c-onroute)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <g fill="var(--c-gps)" stroke="var(--c-gps-stroke)">
        <circle cx="5" cy="21" r="2.3" />
        <circle cx="13" cy="19" r="2.3" />
        <circle cx="17" cy="17" r="2.3" />
        <circle cx="27" cy="11" r="2.3" />
      </g>
    </svg>
  );
}

/** A dot and a short label for the replay API, from the live /api/health answer. Colour is never the only cue: the label and the dot's shape change too. */
function StatusDot({ health, current }: { health: HealthState; current: boolean }) {
  const { label, title } = describeHealth(health);
  return (
    <a className={`status-dot is-${health.level}`} href="#/system" title={title} aria-label={`${title} Open the System page.`} aria-current={current ? 'page' : undefined}>
      <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">
        {health.level === 'live' && <circle cx="6" cy="6" r="5" />}
        {health.level === 'degraded' && <path d="M6 0.8 L11.2 10.6 H0.8 Z" />}
        {health.level === 'down' && <rect x="1" y="1" width="10" height="10" />}
        {health.level === 'checking' && <circle cx="6" cy="6" r="4.2" fill="none" strokeWidth="1.6" strokeDasharray="3 2" />}
      </svg>
      <span>{label}</span>
    </a>
  );
}

/** The sheet's title strip: the name, the places the site goes (Source leaves the site), the API status, and the light and night-chart switch. */
export function Header({ route, theme, onToggleTheme, health, onGuide }: Props) {
  return (
    <header className="masthead">
      <a className="brand" href="#/replay" aria-label="PathSnap, replay">
        <Mark />
        <span className="brand-name">PathSnap</span>
      </a>
      <nav className="nav" aria-label="Sections" data-guide="nav">
        <ul>
          {VIEWS.map((v) => (
            <li key={v}>
              <a href={v === 'replay' ? formatRoute({ view: 'replay', trip: route.view === 'replay' ? route.trip : null }) : formatRoute({ view: v })} aria-current={route.view === v ? 'page' : undefined}>
                {VIEW_TITLES[v]}
              </a>
            </li>
          ))}
          <li>
            <a href={REPO_URL} rel="noopener">
              Source
            </a>
          </li>
        </ul>
      </nav>
      <StatusDot health={health} current={route.view === 'system'} />
      <button type="button" className="guide-btn" onClick={onGuide} title="A short tour of the controls (G)">
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
          <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M6.2 6.2a1.9 1.9 0 1 1 2.7 1.7c-.6.3-.9.7-.9 1.4M8 11.4v.1" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
        Guide
      </button>
      <button type="button" className="theme-btn" onClick={onToggleTheme} aria-pressed={theme === 'dark'} aria-label="Night chart theme">
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
          {theme === 'dark' ? (
            <path d="M16.5 12.2A7 7 0 0 1 7.8 3.5a7 7 0 1 0 8.7 8.7z" fill="currentColor" />
          ) : (
            <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <circle cx="10" cy="10" r="3.6" />
              <path d="M10 1.8v2.2M10 16v2.2M1.8 10H4M16 10h2.2M4.2 4.2l1.6 1.6M14.2 14.2l1.6 1.6M4.2 15.8l1.6-1.6M14.2 5.8l1.6-1.6" />
            </g>
          )}
        </svg>
        <span>{theme === 'dark' ? 'Night' : 'Day'}</span>
      </button>
    </header>
  );
}
