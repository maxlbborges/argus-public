/**
 * Ticket #4 "Harden the local API": HTTP behaviour of the app (red phase, written before the implementation).
 *
 * CONTRACT for hephaestus
 * -----------------------
 * `server/app.ts` must export
 *
 *   createApp(opts: AppOptions): Express
 *
 *   interface AppOptions {
 *     token: string;            // session token; createApp throws if it is shorter than 32 chars
 *     port: number;             // the port this server listens on (used by the Host check)
 *     allowedOrigins: string[]; // exact Origin values the UI uses, e.g. dev: http://localhost:5177 + http://127.0.0.1:5177,
 *                               // prod: http://localhost:7077 + http://127.0.0.1:7077
 *     dev?: boolean;            // true = mount the dev bootstrap route GET /api/bootstrap
 *     distDir?: string;         // prod: serve this built UI (static + SPA fallback) with the token injected
 *   }
 *
 * Importing server/app.ts must NOT listen. index.ts becomes: loadDotEnv, assertLoopbackHost(HOST), token =
 * generateToken(), createApp(...), app.listen(PORT, HOST). Tests mount the app on an http.Server bound to port 0.
 *
 * Rules, in order, for EVERY request:
 *   1. Host must be exactly `localhost:<port>` or `127.0.0.1:<port>`, else 403 (DNS rebinding).
 *      In dev the Vite proxy must use changeOrigin: true so proxied calls arrive as Host 127.0.0.1:<port>
 *      (see server/index.test.ts).
 *   2. If an Origin header is present it must be in allowedOrigins, else 403 ('null' included).
 *      No Origin is fine (same-origin GETs and navigations don't send one; neither does curl).
 *   3. Every /api/* route except /api/health (and /api/bootstrap in dev) needs `Authorization: Bearer <token>`,
 *      else 401, checked BEFORE any handler runs (no side effects), unknown /api routes included.
 *      Compared in constant time; wrong lengths and odd bytes give 401, never 500. The token is accepted
 *      ONLY from that header (a ?token= query on an HTTP route does not count).
 *   4. No CORS at all: no Access-Control-Allow-* header on any response. A preflight OPTIONS from a foreign
 *      Origin gets 403 (rule 2).
 *
 * Bootstrap (how the UI gets the token):
 *   - prod: GET / and any SPA fallback path return distDir/index.html with
 *       <meta name="argus-token" content="<token>">
 *     injected into <head>, with `Cache-Control: no-store`. The file on disk is never modified.
 *     Static assets keep working without a token. (Use express.static with index: false so / goes through the injector.)
 *   - dev: GET /api/bootstrap returns JSON { token } with `Cache-Control: no-store`, subject to rules 1 and 2, and
 *     refused with 403 when `Sec-Fetch-Site` is present and is not `same-origin` or `none`
 *     (blocks cross-site no-cors reads). When dev is false the route does not exist (falls under rule 3).
 *   - A cross-origin page can't read the token: foreign Origin and foreign Host get 403 and no ACAO header.
 *
 * /api/health decision: NO token needed, so local liveness checks (scripts, start.command, ARGUS itself) keep
 * working with a plain curl. Rules 1 and 2 still apply, and the body is only { ok, at }: nothing sensitive.
 *
 * The token never appears in any /api response other than the bootstrap, never in the data dir, never in logs.
 *
 * Scope addition (high-level security):
 *   5. Security headers on EVERY response (200, 401, 403, 404, 413, 415, OPTIONS, static files, HTML, JSON):
 *        X-Content-Type-Options: nosniff
 *        Referrer-Policy: no-referrer
 *        Cross-Origin-Opener-Policy: same-origin
 *        Cross-Origin-Resource-Policy: same-origin
 *        and NO X-Powered-By (app.disable('x-powered-by')).
 *      Set them before the Host/Origin/token guards so refusals carry them too.
 *   6. Content-Security-Policy on every HTML response (prod index + SPA fallback):
 *        default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self' data:;
 *        connect-src 'self' (plus ws://127.0.0.1:<port> ws://localhost:<port> once #5 adds a WebSocket);
 *        object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' is welcome but not tested.
 *      No 'unsafe-inline' / 'unsafe-eval' / wildcards / bare schemes in script-src (or default-src).
 *      Style exception, and why none is needed: style-src stays 'self' with NO 'unsafe-inline'. The built UI loads
 *      its CSS from /assets/*.css, and React's style={...} props are applied through the CSSOM, which CSP doesn't
 *      block. No <style> tags or style="" markup are injected (checked: no dangerouslySetInnerHTML in src/).
 *      What the built CSS does need is data: in img-src (the noise texture and meander SVGs in effects.css and
 *      theme.css) and in font-src (Vite inlines the small @fontsource woff files as data: URIs).
 *      The token goes into a <meta> tag, never an inline <script>, so script-src 'self' holds.
 *   7. POST/PUT/PATCH with a body must send Content-Type application/json (parameters such as charset are fine).
 *      Any other Content-Type (text/plain, form-urlencoded, multipart), or a body with no Content-Type, gets 415,
 *      even with a valid token, before any handler runs. Bodyless POSTs with no Content-Type (e.g. /api/sweep) are allowed.
 *   8. JSON bodies over the size limit (keep it at 1mb or less) get 413, not 500, with no side effects.
 *
 * Round 2 (gaps from the mutation run):
 *   - Host suffix tricks (127.0.0.1.nip.io:<port>, localhost.:<port>, x.localhost:<port>) get 403.
 *   - /api/health is exempt by exact match only: /api/healthz, /api/health/x and POST /api/health need the token.
 *   - X-Frame-Options: DENY on every response, HTML or not.
 *   - Origin is matched exactly: no case folding, no trailing-slash or default-port normalisation.
 *   - Sec-Fetch-Site cross-site or same-site gets 403 on authenticated routes too, even with the token.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { Express } from 'express';

interface AppOptions {
  token: string;
  port: number;
  allowedOrigins: string[];
  dev?: boolean;
  distDir?: string;
}
interface AppModule {
  createApp(opts: AppOptions): Express;
}

// ---------- fixtures: everything lives in a temp dir, nothing touches the real data or ~/.claude ----------

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'argus-harden-api-'));
const DATA_DIR = path.join(TMP, 'data');
const DIST_DIR = path.join(TMP, 'dist');
const ROOTS_DIR = path.join(TMP, 'roots');
const CLAUDE_DIR = path.join(TMP, 'claude');
for (const d of [DATA_DIR, path.join(DIST_DIR, 'assets'), ROOTS_DIR, CLAUDE_DIR]) fs.mkdirSync(d, { recursive: true });

const STAMP = '2026-01-01T00:00:00.000Z';
fs.writeFileSync(
  path.join(DATA_DIR, 'db.json'),
  JSON.stringify({
    version: 1,
    config: { operator: 'TESTER', scanRoots: [ROOTS_DIR], scanDepth: 1, extraAgentPaths: [], extraSkillPaths: [], githubUser: '', telemetry: false },
    projects: [
      {
        id: 'prj_fixture', name: 'Fixture labor', codename: 'FIXTURE', description: '', status: 'active', priority: 'p2', tags: [],
        tasks: [{ id: 'tsk_fixture', title: 'Fixture trial', status: 'todo', priority: 'p2', createdAt: STAMP }],
        source: 'manual', createdAt: STAMP, updatedAt: STAMP,
      },
    ],
    activity: [],
    manualAgents: [],
    manualSkills: [],
    ignoredPaths: [],
    petitions: [{ id: 'pet_fixture', kind: 'review', title: 'Fixture petition', from: 'themis', links: [], status: 'pending', createdAt: STAMP }],
  }),
);

const INDEX_HTML =
  '<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8" />\n    <title>ARGUS fixture</title>\n    <script type="module" src="/assets/app.js"></script>\n  </head>\n  <body><div id="root"></div></body>\n</html>\n';
fs.writeFileSync(path.join(DIST_DIR, 'index.html'), INDEX_HTML);
fs.writeFileSync(path.join(DIST_DIR, 'assets', 'app.js'), 'console.log("fixture bundle");\n');

// The app modules read these at import time.
process.env.ARGUS_DATA_DIR = DATA_DIR;
process.env.CLAUDE_CONFIG_DIR = CLAUDE_DIR;
process.env.GITHUB_TOKEN = '';
process.env.GITHUB_USER = '';

const PROD_TOKEN = crypto.randomBytes(32).toString('base64url');
const DEV_TOKEN = crypto.randomBytes(32).toString('base64url');
const SECRETS = [PROD_TOKEN, DEV_TOKEN];
const redact = (s: string) => SECRETS.reduce((acc, t) => acc.split(t).join('<TOKEN>'), s);
const leaks = (s: string) => SECRETS.some((t) => s.includes(t));

// ---------- log capture: the token must never be written to stdout/stderr/console ----------

const captured: string[] = [];
const restorers: (() => void)[] = [];
function captureLogs() {
  for (const m of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
    const orig = console[m];
    console[m] = (...args: unknown[]) => {
      captured.push(args.map((a) => (typeof a === 'string' ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })())).join(' '));
      orig.apply(console, args.map((a) => (typeof a === 'string' ? redact(a) : a)));
    };
    restorers.push(() => (console[m] = orig));
  }
  for (const stream of [process.stdout, process.stderr]) {
    const orig = stream.write.bind(stream);
    stream.write = ((chunk: unknown, ...rest: unknown[]) => {
      captured.push(typeof chunk === 'string' ? chunk : Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
      return (orig as (...a: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof stream.write;
    restorers.push(() => (stream.write = orig as typeof stream.write));
  }
}

// ---------- servers ----------

interface Srv {
  server: http.Server;
  port: number;
}
async function mount(make: (port: number) => Express): Promise<Srv> {
  const server = http.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  server.on('request', make(port));
  return { server, port };
}

let mod: AppModule;
let prod: Srv;
let dev: Srv;
const DEV_ORIGINS = ['http://localhost:5177', 'http://127.0.0.1:5177'];
const prodOrigins = (port: number) => [`http://localhost:${port}`, `http://127.0.0.1:${port}`];

before(async () => {
  captureLogs();
  mod = (await import(new URL('./app.ts', import.meta.url).href)) as AppModule;
  prod = await mount((port) => mod.createApp({ token: PROD_TOKEN, port, allowedOrigins: prodOrigins(port), distDir: DIST_DIR }));
  dev = await mount((port) => mod.createApp({ token: DEV_TOKEN, port, allowedOrigins: DEV_ORIGINS, dev: true }));
});

after(() => {
  for (const s of [prod, dev]) {
    if (!s) continue;
    s.server.closeAllConnections();
    s.server.close();
  }
  for (const r of restorers.reverse()) r();
  fs.rmSync(TMP, { recursive: true, force: true });
});

// ---------- raw HTTP helper (lets us set any Host header) ----------

interface Res {
  status: number;
  headers: http.IncomingHttpHeaders;
  text: string;
}
const allResponses: { label: string; res: Res }[] = [];

function call(
  srv: Srv,
  opts: { method?: string; path?: string; host?: string; origin?: string; token?: string; headers?: Record<string, string>; body?: unknown; raw?: string | Buffer } = {},
): Promise<Res> {
  const method = opts.method ?? 'GET';
  const p = opts.path ?? '/';
  const headers: Record<string, string> = { host: opts.host ?? `127.0.0.1:${srv.port}`, ...(opts.headers ?? {}) };
  if (opts.origin !== undefined) headers.origin = opts.origin;
  if (opts.token !== undefined) headers.authorization = `Bearer ${opts.token}`;
  // `raw` sends the bytes as-is with whatever content-type the caller set (or none)
  const payload = opts.raw !== undefined ? opts.raw : opts.body === undefined ? undefined : JSON.stringify(opts.body);
  if (opts.raw === undefined && payload !== undefined) headers['content-type'] = 'application/json';
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: srv.port, method, path: p, headers }, (r) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => {
        const res = { status: r.statusCode ?? 0, headers: r.headers, text: Buffer.concat(chunks).toString('utf8') };
        allResponses.push({ label: `${method} ${p} host=${headers.host} origin=${headers.origin ?? '-'}`, res });
        resolve(res);
      });
    });
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

const show = (r: Res) => `${r.status} ${redact(r.text).slice(0, 200)}`;
const dataDirContents = () =>
  fs.readdirSync(DATA_DIR).map((f) => {
    const full = path.join(DATA_DIR, f);
    return fs.statSync(full).isFile() ? fs.readFileSync(full, 'utf8') : '';
  }).join('\n');

/** Every /api route the server has today, with a harmless body for the mutating ones. */
const API_ROUTES: [method: string, path: string, body?: unknown][] = [
  ['GET', '/api/state'],
  ['GET', '/api/roots'],
  ['GET', '/api/discovered'],
  ['GET', '/api/units'],
  ['GET', '/api/live'],
  ['GET', '/api/telemetry'],
  ['GET', '/api/github'],
  ['GET', '/api/petitions/checks'],
  ['PUT', '/api/config', { operator: 'MALLORY' }],
  ['POST', '/api/sweep'],
  ['POST', '/api/projects', { name: 'Injected labor' }],
  ['PATCH', '/api/projects/prj_fixture', { name: 'Hijacked labor' }],
  ['DELETE', '/api/projects/prj_fixture'],
  ['POST', '/api/projects/prj_fixture/tasks', { title: 'Injected trial' }],
  ['PATCH', '/api/projects/prj_fixture/tasks/tsk_fixture', { status: 'done' }],
  ['DELETE', '/api/projects/prj_fixture/tasks/tsk_fixture'],
  ['POST', '/api/discovered/ignore', { path: '/injected' }],
  ['POST', '/api/discovered/unignore'],
  ['POST', '/api/units/agents', { name: 'mallory' }],
  ['DELETE', '/api/units/agents/mu_fixture'],
  ['POST', '/api/petitions', { title: 'Grant me a shell' }],
  ['PATCH', '/api/petitions/pet_fixture', { status: 'granted' }],
  ['DELETE', '/api/petitions/pet_fixture'],
  ['GET', '/api/does-not-exist'],
];

// =====================================================================================================

describe('createApp options', () => {
  test('refuses an empty or short token', () => {
    assert.throws(() => mod.createApp({ token: '', port: 7077, allowedOrigins: DEV_ORIGINS }));
    assert.throws(() => mod.createApp({ token: 'short-token', port: 7077, allowedOrigins: DEV_ORIGINS }));
  });
});

describe('1. Host check (DNS rebinding)', () => {
  test('Host evil.example is refused with 403 on the page, health and authenticated API calls', async () => {
    for (const host of ['evil.example', `evil.example:${prod.port}`]) {
      for (const [p, token] of [['/', undefined], ['/api/health', undefined], ['/api/state', PROD_TOKEN]] as const) {
        const r = await call(prod, { path: p, host, token });
        assert.equal(r.status, 403, `${p} with Host ${host}: ${show(r)}`);
        assert.ok(!leaks(r.text), `${p} with Host ${host} leaked the token`);
      }
    }
  });

  test('a rebinding Host cannot reach the dev bootstrap either', async () => {
    const r = await call(dev, { path: '/api/bootstrap', host: `evil.example:${dev.port}`, headers: { 'sec-fetch-site': 'same-origin' } });
    assert.equal(r.status, 403, show(r));
    assert.ok(!leaks(r.text), 'bootstrap leaked the token to a rebinding Host');
  });

  test('localhost:<port> and 127.0.0.1:<port> are allowed', async () => {
    for (const host of [`localhost:${prod.port}`, `127.0.0.1:${prod.port}`]) {
      const h = await call(prod, { path: '/api/health', host });
      assert.equal(h.status, 200, `health via ${host}: ${show(h)}`);
      const s = await call(prod, { path: '/api/state', host, token: PROD_TOKEN });
      assert.equal(s.status, 200, `state via ${host}: ${show(s)}`);
    }
  });

  test('a loopback Host on the wrong port is refused with 403', async () => {
    for (const host of [`127.0.0.1:${prod.port + 1}`, `localhost:${prod.port + 1}`, 'localhost', '127.0.0.1']) {
      const r = await call(prod, { path: '/api/state', host, token: PROD_TOKEN });
      assert.equal(r.status, 403, `Host ${host}: ${show(r)}`);
    }
    // In dev the UI port is not the API port: the Vite proxy must rewrite Host (changeOrigin) instead.
    const viaUiPort = await call(dev, { path: '/api/state', host: 'localhost:5177', token: DEV_TOKEN });
    assert.equal(viaUiPort.status, 403, `dev Host localhost:5177: ${show(viaUiPort)}`);
  });
});

describe('2. Origin check', () => {
  test('a foreign Origin gets 403, even with the right token', async () => {
    for (const origin of ['https://evil.example', `http://localhost:${prod.port + 1}`, 'null']) {
      const get = await call(prod, { path: '/api/state', origin, token: PROD_TOKEN });
      assert.equal(get.status, 403, `GET /api/state Origin ${origin}: ${show(get)}`);
      const put = await call(prod, { method: 'PUT', path: '/api/config', origin, token: PROD_TOKEN, body: { operator: 'MALLORY' } });
      assert.equal(put.status, 403, `PUT /api/config Origin ${origin}: ${show(put)}`);
      const page = await call(prod, { path: '/', origin });
      assert.equal(page.status, 403, `GET / Origin ${origin}: ${show(page)}`);
      assert.ok(!leaks(page.text), `GET / with Origin ${origin} leaked the token`);
      const health = await call(prod, { path: '/api/health', origin });
      assert.equal(health.status, 403, `GET /api/health Origin ${origin}: ${show(health)}`);
    }
    const state = await call(prod, { path: '/api/state', token: PROD_TOKEN });
    assert.notEqual(JSON.parse(state.text).config.operator, 'MALLORY', 'a refused PUT must not change the config');
  });

  test('the allowed UI origins work (with the token)', async () => {
    for (const origin of prodOrigins(prod.port)) {
      const r = await call(prod, { path: '/api/state', origin, token: PROD_TOKEN });
      assert.equal(r.status, 200, `prod Origin ${origin}: ${show(r)}`);
    }
    for (const origin of DEV_ORIGINS) {
      const r = await call(dev, { path: '/api/state', origin, token: DEV_TOKEN });
      assert.equal(r.status, 200, `dev Origin ${origin}: ${show(r)}`);
    }
    const created = await call(prod, { method: 'POST', path: '/api/projects', origin: `http://localhost:${prod.port}`, token: PROD_TOKEN, body: { name: 'Allowed origin labor' } });
    assert.equal(created.status, 201, show(created));
  });

  test('no Origin: the HTML page loads without a token, but API routes still need one', async () => {
    const page = await call(prod, { path: '/' });
    assert.equal(page.status, 200, show(page));
    assert.match(String(page.headers['content-type']), /text\/html/);
    const noToken = await call(prod, { path: '/api/state' });
    assert.equal(noToken.status, 401, show(noToken));
    const withToken = await call(prod, { path: '/api/state', token: PROD_TOKEN });
    assert.equal(withToken.status, 200, `same-origin GET / curl with the token: ${show(withToken)}`);
  });
});

describe('3. Session token', () => {
  test('missing token: 401 on every /api route, GET and mutating alike, with no side effects', async () => {
    const before = fs.readFileSync(path.join(DATA_DIR, 'db.json'), 'utf8');
    for (const [method, p, body] of API_ROUTES) {
      const r = await call(prod, { method, path: p, body, origin: `http://localhost:${prod.port}` });
      assert.equal(r.status, 401, `${method} ${p}: ${show(r)}`);
    }
    assert.equal(fs.readFileSync(path.join(DATA_DIR, 'db.json'), 'utf8'), before, 'an unauthenticated request changed the data file');
  });

  test('wrong token: 401 on every /api route, never 500', async () => {
    const t = PROD_TOKEN;
    const flipped = t.slice(0, -1) + (t.endsWith('A') ? 'B' : 'A');
    const wrong = [flipped, t.slice(0, 8), t + 'x', t.toUpperCase() === t ? t.toLowerCase() : t.toUpperCase(), 'é'.repeat(t.length), DEV_TOKEN];
    const before = fs.readFileSync(path.join(DATA_DIR, 'db.json'), 'utf8');
    for (const [method, p, body] of API_ROUTES) {
      for (const w of wrong) {
        const r = await call(prod, { method, path: p, body, headers: { authorization: `Bearer ${w}` } });
        assert.equal(r.status, 401, `${method} ${p} with a wrong token (len ${w.length}): ${show(r)}`);
      }
    }
    assert.equal(fs.readFileSync(path.join(DATA_DIR, 'db.json'), 'utf8'), before, 'a wrong-token request changed the data file');
  });

  test('the token only counts as `Authorization: Bearer <token>`', async () => {
    const variants: Record<string, string>[] = [
      { authorization: PROD_TOKEN }, // no scheme
      { authorization: `Basic ${PROD_TOKEN}` },
      { authorization: 'Bearer ' },
    ];
    for (const headers of variants) {
      const r = await call(prod, { path: '/api/state', headers });
      assert.equal(r.status, 401, `Authorization "${redact(headers.authorization)}": ${show(r)}`);
    }
    const inQuery = await call(prod, { path: `/api/state?token=${PROD_TOKEN}` });
    assert.equal(inQuery.status, 401, `token in the query string: ${show(inQuery)}`);
  });

  test('the correct token works, GET and mutating', async () => {
    const auth = { token: PROD_TOKEN };
    const state = await call(prod, { path: '/api/state', ...auth });
    assert.equal(state.status, 200, show(state));
    const cfg = await call(prod, { method: 'PUT', path: '/api/config', body: { operator: 'TESTER' }, ...auth });
    assert.equal(cfg.status, 200, show(cfg));
    const proj = await call(prod, { method: 'POST', path: '/api/projects', body: { name: 'Token labor' }, ...auth });
    assert.equal(proj.status, 201, show(proj));
    const id = JSON.parse(proj.text).id as string;
    const task = await call(prod, { method: 'POST', path: `/api/projects/${id}/tasks`, body: { title: 'Token trial' }, ...auth });
    assert.equal(task.status, 201, show(task));
    const pet = await call(prod, { method: 'POST', path: '/api/petitions', body: { title: 'May I test?', from: 'themis' }, ...auth });
    assert.equal(pet.status, 201, show(pet));
    const del = await call(prod, { method: 'DELETE', path: `/api/projects/${id}`, ...auth });
    assert.equal(del.status, 204, show(del));
  });

  test('a server only accepts its own token', async () => {
    const r = await call(dev, { path: '/api/state', token: PROD_TOKEN });
    assert.equal(r.status, 401, show(r));
  });

  test('no /api response other than the bootstrap contains the token', async () => {
    for (const srv of [prod, dev]) {
      const token = srv === prod ? PROD_TOKEN : DEV_TOKEN;
      for (const [method, p, body] of API_ROUTES.filter(([m, pp]) => m === 'GET' || pp === '/api/sweep')) {
        for (const t of [token, undefined]) {
          const r = await call(srv, { method, path: p, body, token: t });
          assert.ok(!leaks(r.text) && !leaks(JSON.stringify(r.headers)), `${method} ${p} (${t ? 'with' : 'without'} token) returned the token`);
        }
      }
      const health = await call(srv, { path: '/api/health' });
      assert.ok(!leaks(health.text), '/api/health returned the token');
    }
  });

  test('the token is never written to the data directory', async () => {
    // make sure there were writes (the mutating calls above), then scan every file in the data dir
    const pet = await call(prod, { method: 'POST', path: '/api/petitions', body: { title: 'Write something' }, token: PROD_TOKEN });
    assert.equal(pet.status, 201, show(pet));
    assert.ok(!leaks(dataDirContents()), 'the token was persisted in the data directory');
  });

  test('the token is never written to disk in the built UI', () => {
    assert.equal(fs.readFileSync(path.join(DIST_DIR, 'index.html'), 'utf8'), INDEX_HTML, 'dist/index.html on disk was modified');
  });
});

describe('4. Bootstrap', () => {
  test('prod: GET / serves index.html with the token injected as <meta name="argus-token">, not cached', async () => {
    const r = await call(prod, { path: '/', headers: { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate' } });
    assert.equal(r.status, 200, show(r));
    assert.ok(r.text.includes(`<meta name="argus-token" content="${PROD_TOKEN}">`), `token meta tag missing from: ${redact(r.text).slice(0, 300)}`);
    assert.ok(r.text.indexOf('argus-token') < r.text.indexOf('</head>'), 'the meta tag belongs in <head>');
    assert.match(String(r.headers['cache-control']), /no-store/);
  });

  test('prod: SPA fallback paths get the same injected page', async () => {
    const r = await call(prod, { path: '/labors/some-deep-link' });
    assert.equal(r.status, 200, show(r));
    assert.ok(r.text.includes(`<meta name="argus-token" content="${PROD_TOKEN}">`), 'SPA fallback page has no token');
    assert.match(String(r.headers['cache-control']), /no-store/);
  });

  test('prod: static assets still load without a token', async () => {
    const r = await call(prod, { path: '/assets/app.js' });
    assert.equal(r.status, 200, show(r));
    assert.ok(r.text.includes('fixture bundle'));
  });

  test('prod: there is no bootstrap route (no token handed out over /api)', async () => {
    const r = await call(prod, { path: '/api/bootstrap', headers: { 'sec-fetch-site': 'same-origin' } });
    assert.notEqual(r.status, 200, show(r));
    assert.ok(!leaks(r.text), 'prod /api/bootstrap leaked the token');
  });

  test('dev: GET /api/bootstrap hands the token to a same-origin caller, not cached', async () => {
    const plain = await call(dev, { path: '/api/bootstrap', headers: { 'sec-fetch-site': 'same-origin' } });
    assert.equal(plain.status, 200, show(plain));
    assert.equal(JSON.parse(plain.text).token, DEV_TOKEN);
    assert.match(String(plain.headers['cache-control']), /no-store/);
    const withOrigin = await call(dev, { path: '/api/bootstrap', origin: 'http://localhost:5177' });
    assert.equal(withOrigin.status, 200, show(withOrigin));
    assert.equal(JSON.parse(withOrigin.text).token, DEV_TOKEN);
  });

  test('dev: a cross-origin page cannot get the token from the bootstrap', async () => {
    const foreign = await call(dev, { path: '/api/bootstrap', origin: 'https://evil.example' });
    assert.equal(foreign.status, 403, show(foreign));
    assert.ok(!leaks(foreign.text));
    const nullOrigin = await call(dev, { path: '/api/bootstrap', origin: 'null' });
    assert.equal(nullOrigin.status, 403, show(nullOrigin));
    // a cross-site no-cors fetch sends no Origin on GET, but the browser marks it with Sec-Fetch-Site
    for (const site of ['cross-site', 'same-site']) {
      const r = await call(dev, { path: '/api/bootstrap', headers: { 'sec-fetch-site': site, 'sec-fetch-mode': 'no-cors' } });
      assert.equal(r.status, 403, `Sec-Fetch-Site ${site}: ${show(r)}`);
      assert.ok(!leaks(r.text));
    }
    for (const r of [foreign, nullOrigin]) assert.equal(r.headers['access-control-allow-origin'], undefined);
  });
});

describe('5. No CORS', () => {
  test('a preflight from a foreign origin is refused and approves nothing', async () => {
    for (const p of ['/api/config', '/api/state', '/api/bootstrap', '/api/health']) {
      for (const srv of [prod, dev]) {
        const r = await call(srv, {
          method: 'OPTIONS',
          path: p,
          origin: 'https://evil.example',
          headers: { 'access-control-request-method': 'PUT', 'access-control-request-headers': 'authorization,content-type' },
        });
        assert.equal(r.status, 403, `OPTIONS ${p}: ${show(r)}`);
        for (const h of ['access-control-allow-origin', 'access-control-allow-methods', 'access-control-allow-headers', 'access-control-allow-credentials']) {
          assert.equal(r.headers[h], undefined, `OPTIONS ${p} sent ${h}`);
        }
      }
    }
  });

  test('a preflight from an allowed origin is not approved either (the UI never needs CORS)', async () => {
    const r = await call(dev, {
      method: 'OPTIONS',
      path: '/api/config',
      origin: 'http://localhost:5177',
      headers: { 'access-control-request-method': 'PUT', 'access-control-request-headers': 'authorization,content-type' },
    });
    assert.equal(r.headers['access-control-allow-origin'], undefined);
    assert.equal(r.headers['access-control-allow-headers'], undefined);
  });

  test('no response in this whole file carried an Access-Control-Allow-* header', () => {
    assert.ok(allResponses.length > 50, 'expected the earlier tests to have made requests');
    const bad = allResponses.filter(({ res }) => Object.keys(res.headers).some((h) => h.startsWith('access-control-allow-')));
    assert.deepEqual(bad.map((b) => b.label), []);
  });
});

describe('/api/health (token-exempt by design)', () => {
  test('is reachable without a token for local checks and returns only { ok, at }', async () => {
    for (const srv of [prod, dev]) {
      const r = await call(srv, { path: '/api/health' });
      assert.equal(r.status, 200, show(r));
      const body = JSON.parse(r.text);
      assert.equal(body.ok, true);
      assert.deepEqual(Object.keys(body).sort(), ['at', 'ok']);
    }
  });
});

describe('6. Content-Security-Policy on HTML', () => {
  const parseCsp = (v: unknown): Map<string, string[]> => {
    assert.equal(typeof v, 'string', 'Content-Security-Policy header missing');
    const m = new Map<string, string[]>();
    for (const part of (v as string).split(';')) {
      const [name, ...srcs] = part.trim().split(/\s+/);
      if (name) m.set(name.toLowerCase(), srcs);
    }
    return m;
  };
  const effective = (csp: Map<string, string[]>, d: string) => csp.get(d) ?? csp.get('default-src') ?? [];

  for (const p of ['/', '/labors/some-deep-link']) {
    test(`GET ${p} carries a strict CSP`, async () => {
      const r = await call(prod, { path: p });
      assert.equal(r.status, 200, show(r));
      const csp = parseCsp(r.headers['content-security-policy']);
      assert.deepEqual(csp.get('default-src'), ["'self'"]);
      for (const d of ['script-src', 'default-src']) {
        const srcs = effective(csp, d);
        for (const bad of ["'unsafe-inline'", "'unsafe-eval'", "'unsafe-hashes'", "'wasm-unsafe-eval'", '*', 'data:', 'blob:', 'http:', 'https:']) {
          assert.ok(!srcs.includes(bad), `${d} must not allow ${bad}: ${srcs.join(' ')}`);
        }
      }
      const allowedConnect = new Set(["'self'", `ws://127.0.0.1:${prod.port}`, `ws://localhost:${prod.port}`]);
      const connect = effective(csp, 'connect-src');
      assert.ok(connect.length > 0 && connect.every((s) => allowedConnect.has(s)), `connect-src too wide: ${connect.join(' ')}`);
      assert.deepEqual(csp.get('frame-ancestors'), ["'none'"]);
      assert.deepEqual(csp.get('object-src'), ["'none'"]);
      assert.deepEqual(csp.get('base-uri'), ["'none'"]);
      const style = effective(csp, 'style-src');
      assert.ok(!style.includes("'unsafe-inline'") && !style.includes('*'), `style-src needs no inline exception: ${style.join(' ')}`);
    });
  }

  test('the CSP still lets the built UI render (data: fonts and SVG backgrounds, nothing wider)', async () => {
    const csp = parseCsp((await call(prod, { path: '/' })).headers['content-security-policy']);
    for (const d of ['img-src', 'font-src']) {
      const srcs = effective(csp, d);
      assert.ok(srcs.includes("'self'") && srcs.includes('data:'), `${d} must allow 'self' and data: for the built CSS: ${srcs.join(' ')}`);
      assert.ok(!srcs.some((s) => s === '*' || s === 'http:' || s === 'https:'), `${d} too wide: ${srcs.join(' ')}`);
    }
  });
});

describe('7. Mutating routes require Content-Type: application/json', () => {
  const projectCount = () => JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'db.json'), 'utf8')).projects.length as number;

  test('text/plain, form-encoded, multipart or missing Content-Type get 415 even with a valid token', async () => {
    const before = projectCount();
    const cases: { ct?: string; raw: string }[] = [
      { ct: 'text/plain', raw: '{"name":"Simple request CSRF"}' },
      { ct: 'text/plain;charset=UTF-8', raw: '{"name":"Simple request CSRF"}' },
      { ct: 'application/x-www-form-urlencoded', raw: 'name=Form+CSRF' },
      { ct: 'multipart/form-data; boundary=x', raw: '--x\r\nContent-Disposition: form-data; name="name"\r\n\r\nMultipart CSRF\r\n--x--\r\n' },
      { ct: undefined, raw: '{"name":"No content type"}' },
    ];
    for (const { ct, raw } of cases) {
      for (const [method, p] of [['POST', '/api/projects'], ['PUT', '/api/config'], ['PATCH', '/api/projects/prj_fixture'], ['POST', '/api/petitions']]) {
        const r = await call(prod, { method, path: p, token: PROD_TOKEN, headers: ct ? { 'content-type': ct } : {}, raw });
        assert.equal(r.status, 415, `${method} ${p} as ${ct ?? '(none)'}: ${show(r)}`);
      }
    }
    assert.equal(projectCount(), before, 'a 415 request still created a labor');
  });

  test('application/json with a charset parameter is accepted', async () => {
    const r = await call(prod, {
      method: 'POST', path: '/api/projects', token: PROD_TOKEN,
      headers: { 'content-type': 'application/json; charset=utf-8' }, raw: JSON.stringify({ name: 'Charset labor' }),
    });
    assert.equal(r.status, 201, show(r));
  });
});

describe('8. Request size limit', () => {
  test('an oversized JSON body gets 413 (not 500), even with a valid token, and changes nothing', async () => {
    const before = fs.readFileSync(path.join(DATA_DIR, 'db.json'), 'utf8');
    const huge = JSON.stringify({ name: 'Huge labor', description: 'x'.repeat(2 * 1024 * 1024) });
    for (const [method, p] of [['POST', '/api/projects'], ['PUT', '/api/config']]) {
      const r = await call(prod, { method, path: p, token: PROD_TOKEN, headers: { 'content-type': 'application/json' }, raw: huge });
      assert.equal(r.status, 413, `${method} ${p}: ${show(r)}`);
    }
    assert.equal(fs.readFileSync(path.join(DATA_DIR, 'db.json'), 'utf8'), before);
  });
});

describe('9. Security headers on every response', () => {
  test('the representative responses each carry them', async () => {
    const samples: [string, Res][] = [
      ['GET / (html)', await call(prod, { path: '/' })],
      ['GET /assets/app.js (static)', await call(prod, { path: '/assets/app.js' })],
      ['GET /api/health', await call(prod, { path: '/api/health' })],
      ['GET /api/state 200', await call(prod, { path: '/api/state', token: PROD_TOKEN })],
      ['GET /api/state 401', await call(prod, { path: '/api/state' })],
      ['GET /api/state bad Host', await call(prod, { path: '/api/state', host: 'evil.example' })],
      ['GET /api/state foreign Origin', await call(prod, { path: '/api/state', origin: 'https://evil.example', token: PROD_TOKEN })],
      ['PATCH missing labor 404', await call(prod, { method: 'PATCH', path: '/api/projects/prj_missing', token: PROD_TOKEN, body: {} })],
      ['dev bootstrap', await call(dev, { path: '/api/bootstrap', headers: { 'sec-fetch-site': 'same-origin' } })],
      ['OPTIONS preflight', await call(dev, { method: 'OPTIONS', path: '/api/config', origin: 'https://evil.example' })],
    ];
    for (const [label, r] of samples) {
      assert.equal(r.headers['x-content-type-options'], 'nosniff', `${label}: x-content-type-options`);
      assert.equal(r.headers['referrer-policy'], 'no-referrer', `${label}: referrer-policy`);
      assert.equal(r.headers['cross-origin-opener-policy'], 'same-origin', `${label}: cross-origin-opener-policy`);
      assert.equal(r.headers['cross-origin-resource-policy'], 'same-origin', `${label}: cross-origin-resource-policy`);
      assert.equal(r.headers['x-powered-by'], undefined, `${label}: x-powered-by must be gone`);
    }
  });

  test('no response in this whole file lacked them', () => {
    const bad = allResponses.filter(
      ({ res }) =>
        res.headers['x-content-type-options'] !== 'nosniff' ||
        res.headers['referrer-policy'] !== 'no-referrer' ||
        res.headers['cross-origin-opener-policy'] !== 'same-origin' ||
        res.headers['cross-origin-resource-policy'] !== 'same-origin' ||
        res.headers['x-powered-by'] !== undefined,
    );
    assert.equal(bad.length, 0, `${bad.length}/${allResponses.length} responses missing security headers, e.g. ${bad.slice(0, 3).map((b) => b.label).join(' | ')}`);
  });
});

describe('round 2: gaps found by the mutation run', () => {
  test('Host suffix tricks get 403', async () => {
    for (const host of [`127.0.0.1.nip.io:${prod.port}`, `localhost.:${prod.port}`, `x.localhost:${prod.port}`, `127.0.0.1:${prod.port}.evil.example`]) {
      for (const [p, token] of [['/api/health', undefined], ['/api/state', PROD_TOKEN], ['/', undefined]] as const) {
        const r = await call(prod, { path: p, host, token });
        assert.equal(r.status, 403, `${p} with Host ${host}: ${show(r)}`);
      }
    }
  });

  test('/api/health is exempt by exact match only', async () => {
    for (const p of ['/api/healthz', '/api/health/x', '/api/health-check', '/api/health.json']) {
      const r = await call(prod, { path: p });
      assert.equal(r.status, 401, `GET ${p} without a token: ${show(r)}`);
    }
    const post = await call(prod, { method: 'POST', path: '/api/health', body: {} });
    assert.equal(post.status, 401, `POST /api/health without a token: ${show(post)}`);
    assert.equal((await call(prod, { path: '/api/health' })).status, 200);
  });

  test('X-Frame-Options: DENY on HTML and non-HTML responses alike', async () => {
    const samples: [string, Res][] = [
      ['html', await call(prod, { path: '/' })],
      ['static js', await call(prod, { path: '/assets/app.js' })],
      ['health json', await call(prod, { path: '/api/health' })],
      ['401', await call(prod, { path: '/api/state' })],
      ['403 host', await call(prod, { path: '/api/state', host: 'evil.example' })],
      ['200 json', await call(prod, { path: '/api/state', token: PROD_TOKEN })],
      ['dev bootstrap', await call(dev, { path: '/api/bootstrap', headers: { 'sec-fetch-site': 'same-origin' } })],
    ];
    for (const [label, r] of samples) assert.equal(String(r.headers['x-frame-options']).toUpperCase(), 'DENY', `${label}: x-frame-options`);
  });

  test('Origin is matched exactly (no case or trailing-slash normalisation)', async () => {
    const variants = ['http://LOCALHOST:5177', 'HTTP://localhost:5177', 'http://localhost:5177/', 'http://localhost:5177.evil.example', 'https://localhost:5177', 'http://localhost'];
    for (const origin of variants) {
      const r = await call(dev, { path: '/api/state', origin, token: DEV_TOKEN });
      assert.equal(r.status, 403, `Origin ${JSON.stringify(origin)}: ${show(r)}`);
    }
    assert.equal((await call(dev, { path: '/api/state', origin: 'http://localhost:5177', token: DEV_TOKEN })).status, 200);
  });

  test('Sec-Fetch-Site cross-site or same-site gets 403 on authenticated routes, even with the token', async () => {
    for (const site of ['cross-site', 'same-site']) {
      const get = await call(prod, { path: '/api/state', token: PROD_TOKEN, headers: { 'sec-fetch-site': site } });
      assert.equal(get.status, 403, `GET Sec-Fetch-Site ${site}: ${show(get)}`);
      const post = await call(prod, { method: 'POST', path: '/api/petitions', token: PROD_TOKEN, body: { title: 'cross-site' }, headers: { 'sec-fetch-site': site } });
      assert.equal(post.status, 403, `POST Sec-Fetch-Site ${site}: ${show(post)}`);
    }
    for (const site of ['same-origin', 'none']) {
      const r = await call(prod, { path: '/api/state', token: PROD_TOKEN, headers: { 'sec-fetch-site': site } });
      assert.equal(r.status, 200, `Sec-Fetch-Site ${site}: ${show(r)}`);
    }
  });
});

describe('logs', () => {
  test('the token never reached stdout, stderr or console during this whole file', () => {
    assert.ok(!captured.some(leaks), 'a log line contained the session token');
  });
});
