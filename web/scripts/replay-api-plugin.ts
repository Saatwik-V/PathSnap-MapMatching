import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Connect, Plugin } from 'vite';

const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../api/data');
const ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

function send(res: import('node:http').ServerResponse, status: number, body: unknown): void {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(text);
}

async function readData(name: string): Promise<string> {
  return readFile(path.join(DATA_DIR, name), 'utf8');
}

/** Maps the public API URLs onto the files in web/api/data. Development and `vite preview` only. */
export function createReplayApiMiddleware(): Connect.NextHandleFunction {
  return async (req, res, next) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const p = url.pathname.replace(/\/+$/, '');
    if (!p.startsWith('/api/') && p !== '/api') return next();
    try {
      if (p === '/api/health') {
        const index = JSON.parse(await readData('index.json')) as { trips?: unknown[] };
        return send(res, 200, { status: 'ok', mode: 'replay', trips: index.trips?.length ?? 0, source: 'vite-dev-plugin' });
      }
      if (p === '/api/trips') {
        const index = JSON.parse(await readData('index.json')) as Record<string, unknown>;
        return send(res, 200, { ...index, mode: 'replay' });
      }
      if (p === '/api/summary') return send(res, 200, await readData('summary.json'));
      if (p === '/api/models') return send(res, 200, await readData('models.json'));
      const st = /^\/api\/trips\/([^/]+)\/story$/.exec(p);
      if (st && st[1] && ID_PATTERN.test(st[1])) {
        try {
          return send(res, 200, await readData(`story/${st[1]}.json`));
        } catch {
          return send(res, 404, { detail: 'story not found' });
        }
      }
      const m = /^\/api\/trips\/([^/]+)$/.exec(p);
      if (m && m[1] && ID_PATTERN.test(m[1])) {
        try {
          return send(res, 200, await readData(`trips/${m[1]}.json`));
        } catch {
          return send(res, 404, { detail: 'trip not found' });
        }
      }
      return send(res, 404, { detail: 'not found' });
    } catch (err) {
      return send(res, 500, { detail: err instanceof Error ? err.message : 'error' });
    }
  };
}

export function replayApiPlugin(): Plugin {
  return {
    name: 'pathsnap-replay-api',
    configureServer(server) {
      server.middlewares.use(createReplayApiMiddleware());
    },
    configurePreviewServer(server) {
      server.middlewares.use(createReplayApiMiddleware());
    },
  };
}
