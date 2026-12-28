import { useCallback, useState } from 'react';
import { API, type Api } from '../lib/api';
import { DATA_DOI_URL, DATA_LICENCE_URL, DOCS_URL, REPO_URL } from '../lib/content';
import { describeHealth, type HealthState, type Probe } from '../lib/health';
import { readBuildInfo } from '../lib/buildinfo';
import { ABSENT } from '../lib/format';
import { useAsync } from '../hooks/useAsync';

interface Props {
  api: Api;
  health: HealthState;
  onRecheck: () => Promise<void>;
  checking: boolean;
}

const ENDPOINTS = [API.health, API.trips, API.summary, API.models];

const ARCH: { name: string; where: string; what: string; source: string }[] = [
  {
    name: 'Your browser',
    where: 'on your machine',
    what: 'Runs the page, draws the map and the replay on canvas, and fetches JSON. The only other site it talks to is OpenStreetMap, for map tiles.',
    source: 'web/src',
  },
  {
    name: 'Web app',
    where: 'static files on Vercel',
    what: 'React and TypeScript, built by Vite into plain files that Vercel serves from its CDN.',
    source: 'web/src, web/vercel.json',
  },
  {
    name: 'Replay API',
    where: 'a Python function on Vercel',
    what: 'FastAPI with five read-only GET endpoints. It checks the data when it starts and sends ETag and cache headers. It never runs the model.',
    source: 'web/api/index.py',
  },
  {
    name: 'Replay data',
    where: 'JSON files inside the function',
    what: 'Precomputed results, about 1.6 MB, built from the pipeline\u2019s saved result files by one script with checks. There is no database.',
    source: 'web/api/data, scripts/build_replay_data.py',
  },
];

const LINKS: { label: string; href: string }[] = [
  { label: 'Source code on GitHub', href: REPO_URL },
  { label: 'Documentation folder', href: DOCS_URL },
  { label: 'Results folder: the saved outputs the data is built from', href: `${REPO_URL}/tree/main/results` },
  { label: 'How the live demo is deployed (docs/08)', href: `${REPO_URL}/blob/main/docs/08-live-demo-architecture.md` },
  { label: 'How this site is built (docs/09)', href: `${REPO_URL}/blob/main/docs/09-frontend.md` },
  { label: 'The API source', href: `${REPO_URL}/blob/main/web/api/index.py` },
];

const when = (t: number | null) => (t === null ? ABSENT : new Date(t).toLocaleTimeString());
const ms = (v: number | null) => (v === null ? ABSENT : `${Math.round(v)} ms`);

function Dot({ level }: { level: HealthState['level'] }) {
  return (
    <svg className={`sys-dot is-${level}`} viewBox="0 0 12 12" width="14" height="14" aria-hidden="true" focusable="false">
      {level === 'live' && <circle cx="6" cy="6" r="5" />}
      {level === 'degraded' && <path d="M6 0.8 L11.2 10.6 H0.8 Z" />}
      {level === 'down' && <rect x="1" y="1" width="10" height="10" />}
      {level === 'checking' && <circle cx="6" cy="6" r="4.2" fill="none" strokeWidth="1.6" strokeDasharray="3 2" />}
    </svg>
  );
}

export default function SystemView({ api, health, onRecheck, checking }: Props) {
  const [round, setRound] = useState(0);
  const probes = useAsync<Probe[]>('probes', (s) => Promise.all(ENDPOINTS.map((u) => api.probe(u, s))), undefined, round);
  const recheck = useCallback(() => {
    setRound((n) => n + 1);
    void onRecheck();
  }, [onRecheck]);
  const { label, title } = describeHealth(health);
  const build = readBuildInfo();
  const info = health.info;
  const probing = probes.status === 'loading';
  const busy = checking || probing;

  return (
    <div className="page page-system">
      <header className="page-head">
        <h1>System</h1>
        <p className="lede">
          What is deployed and whether it answers right now. The checks below are real requests your browser made when this page opened; the button repeats them.
        </p>
      </header>

      <section className="block" aria-labelledby="s-live">
        <h2 id="s-live">Is it running?</h2>
        <div className={`sys-status is-${health.level}`} role="status">
          <Dot level={health.level} />
          <div>
            <p className="sys-label">{label}</p>
            <p className="sys-title">{title}</p>
          </div>
          <button type="button" className="btn" onClick={recheck} disabled={busy}>
            {busy ? 'Checking' : 'Check again'}
          </button>
        </div>
        <dl className="settings sys-facts">
          <div>
            <dt>Web app</dt>
            <dd>You are reading it, served from {window.location.host || 'this host'}.</dd>
          </div>
          <div>
            <dt>Replay API</dt>
            <dd>{health.level === 'checking' ? 'Checking' : health.level === 'down' ? 'Not reachable' : info?.status === 'ok' ? 'Answers, status ok' : 'Answers, status not ok'}</dd>
          </div>
          <div>
            <dt>Mode</dt>
            <dd>{info?.mode ?? ABSENT}</dd>
          </div>
          <div>
            <dt>Trips in the data</dt>
            <dd>{info?.trips ?? ABSENT}</dd>
          </div>
          <div>
            <dt>Data version</dt>
            <dd>{info?.dataVersion ?? ABSENT}</dd>
          </div>
          <div>
            <dt>Health check took</dt>
            <dd>
              {ms(health.ms)}, finished at {when(health.checkedAt)}
            </dd>
          </div>
        </dl>
        {health.problem && <p className="aside">{health.problem}</p>}

        <h3 className="sys-sub">Endpoints</h3>
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Endpoint checks">
          <table className="sys-table">
            <caption>One HEAD request to each public endpoint: only the status and the time are read, not the data.</caption>
            <thead>
              <tr>
                <th scope="col">Endpoint</th>
                <th scope="col">Answer</th>
                <th scope="col" className="num">
                  Time
                </th>
              </tr>
            </thead>
            <tbody>
              {ENDPOINTS.map((u) => {
                const p = probes.data?.find((x) => x.url === u);
                return (
                  <tr key={u}>
                    <th scope="row">
                      <a href={u}>{u}</a>
                    </th>
                    <td>{!p ? (probing ? 'Checking' : ABSENT) : p.ok ? `${p.status} ok` : p.status === null ? 'No answer' : `${p.status} error`}</td>
                    <td className="num">{p ? ms(p.ms) : ABSENT}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="block" aria-labelledby="s-arch">
        <h2 id="s-arch">How it is deployed</h2>
        <ol className="arch" aria-label="From the browser to the data">
          {ARCH.map((a) => (
            <li key={a.name}>
              <h3>{a.name}</h3>
              <p className="arch-where">{a.where}</p>
              <p>{a.what}</p>
              <p className="arch-src">{a.source}</p>
            </li>
          ))}
        </ol>
        <p className="aside">
          The data goes the other way: it is read from the files, sent by the function, and drawn by the page. A Render configuration exists as a fallback host for the same API; it is not deployed.
        </p>
      </section>

      <section className="block" aria-labelledby="s-build">
        <h2 id="s-build">This build</h2>
        <dl className="settings sys-facts">
          {build.commit && (
            <div>
              <dt>Commit</dt>
              <dd>{build.commitUrl ? <a href={build.commitUrl}>{build.commit.slice(0, 7)}</a> : build.commit.slice(0, 7)}</dd>
            </div>
          )}
          {build.branch && (
            <div>
              <dt>Branch</dt>
              <dd>{build.branch}</dd>
            </div>
          )}
          <div>
            <dt>Built at</dt>
            <dd>{build.builtAt ? new Date(build.builtAt).toLocaleString() : ABSENT}</dd>
          </div>
        </dl>
        {!build.commit && <p className="aside">This build carries no commit or branch: those are recorded only when Vercel builds the page.</p>}
      </section>

      <section className="block" aria-labelledby="s-honest">
        <h2 id="s-honest">How this demo works</h2>
        <ul className="notes">
          <li>It replays saved results. The candidate search, the classifier, the HMM and the repair ran earlier, offline, on the course dataset, and their outputs are saved as files in the repository.</li>
          <li>It does not match anything live. The model needs the course dataset, which is not published here, so the page cannot take a new trip. The API refuses a prediction request on purpose.</li>
          <li>There is no database, no account and no analytics. The API reads the same files for everyone.</li>
          <li>
            The trip data is adapted from a public map-matching dataset, credited in the footer with its <a href={DATA_DOI_URL}>record</a> and <a href={DATA_LICENCE_URL}>licence</a>.
          </li>
          <li>The numbers on every page are copied from saved result files, and the page says where a figure is a development result and not a blind test.</li>
        </ul>
      </section>

      <section className="block" aria-labelledby="s-links">
        <h2 id="s-links">Look at it yourself</h2>
        <ul className="notes">
          {LINKS.map((l) => (
            <li key={l.href}>
              <a href={l.href}>{l.label}</a>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
