import { Component, lazy, Suspense, useEffect, useMemo, useRef, type ErrorInfo, type ReactNode } from 'react';
import { createApi, type Api } from './lib/api';
import { VIEW_TITLES } from './lib/router';
import { useRoute } from './hooks/useRoute';
import { usePrefersReducedMotion } from './hooks/usePrefersReducedMotion';
import { useTheme } from './hooks/useTheme';
import { useHealth } from './hooks/useHealth';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { LoadingSheet } from './components/Status';
import StoryView from './views/StoryView';

// Everything but the story loads on demand, so the first screen carries no map library.
const ReplayView = lazy(() => import('./views/ReplayView'));
const CompareView = lazy(() => import('./views/CompareView'));
const MethodView = lazy(() => import('./views/MethodView'));
const HowView = lazy(() => import('./views/HowView'));
const SystemView = lazy(() => import('./views/SystemView'));

/** Data saver on, or a device that reports 2 GB of memory or less: treated like reduced motion. */
function lowPower(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  return nav.connection?.saveData === true || (nav.deviceMemory !== undefined && nav.deviceMemory <= 2);
}

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('view failed', error, info.componentStack);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="page">
        <div className="notice" role="alert">
          <h2>This section could not be loaded</h2>
          <p>The code for it did not arrive, or it failed to start. Reload the page to try again; the replay still works.</p>
        </div>
      </div>
    );
  }
}

export default function App({ api: apiProp }: { api?: Api }) {
  const api = useMemo(() => apiProp ?? createApi(), [apiProp]);
  const [route, go] = useRoute();
  const [theme, toggleTheme] = useTheme();
  const reduced = usePrefersReducedMotion();
  const health = useHealth(api);
  const main = useRef<HTMLElement>(null);
  const first = useRef(true);
  // A new section gets its own title and the focus, so a keyboard or screen-reader user starts at the top of it.
  useEffect(() => {
    document.title = route.view === 'story' ? 'PathSnap replay: noisy GPS in, road sequence out' : `${VIEW_TITLES[route.view]} | PathSnap`;
    if (first.current) {
      first.current = false;
      return;
    }
    main.current?.focus({ preventScroll: true });
    window.scrollTo?.(0, 0);
  }, [route.view]);

  return (
    <div className="app" data-view={route.view}>
      <a className="skip" href="#main" onClick={(e) => (e.preventDefault(), main.current?.focus())}>
        Skip to the content
      </a>
      <Header route={route} theme={theme} onToggleTheme={toggleTheme} health={health.state} />
      <main id="main" ref={main} tabIndex={-1} className="main">
        <Boundary>
          <Suspense fallback={<LoadingSheet label="Loading" />}>
            {route.view === 'story' && <StoryView api={api} theme={theme} calm={reduced || lowPower()} health={health.state} />}
            {route.view === 'replay' && <ReplayView api={api} tripId={route.trip} onTrip={(id) => go({ view: 'replay', trip: id })} theme={theme} reducedMotion={reduced} />}
            {route.view === 'compare' && <CompareView api={api} onOpenTrip={(id) => go({ view: 'replay', trip: id })} />}
            {route.view === 'method' && <MethodView api={api} />}
            {route.view === 'how' && <HowView theme={theme} />}
            {route.view === 'system' && <SystemView api={api} health={health.state} onRecheck={health.check} checking={health.busy} />}
          </Suspense>
        </Boundary>
      </main>
      <Footer />
    </div>
  );
}
