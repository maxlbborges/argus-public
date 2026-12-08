/**
 * Ticket #4 "Harden the local API": wiring of the real entry point (red phase, written before the implementation).
 *
 * CONTRACT for hephaestus (see server/app.test.ts and server/security.test.ts for the full rules):
 *   - server/index.ts calls assertLoopbackHost(ARGUS_HOST) before listening. On a non-loopback host without
 *     ARGUS_ALLOW_NON_LOOPBACK=1 it prints an error naming ARGUS_ALLOW_NON_LOOPBACK and exits non-zero, never listening.
 *   - It generates a fresh token per start (generateToken()), passes it to createApp, and never prints it.
 *   - In dev (NODE_ENV !== 'production') it mounts the bootstrap route and allows the Vite UI origins
 *     http://localhost:5177 and http://127.0.0.1:5177.
 *   - vite.config.ts proxies /api to http://127.0.0.1:<ARGUS_PORT> with changeOrigin: true, so proxied requests
 *     reach the API with Host 127.0.0.1:<port> (the strict Host check would refuse localhost:5177).
 *
 * Every spawned server uses a temp data dir, a temp CLAUDE_CONFIG_DIR and no GitHub credentials.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'argus-harden-index-'));
const DATA_DIR = path.join(TMP, 'data');
const CLAUDE_DIR = path.join(TMP, 'claude');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(CLAUDE_DIR, { recursive: true });
fs.writeFileSync(
  path.join(DATA_DIR, 'db.json'),
  JSON.stringify({ version: 1, config: { scanRoots: [TMP], scanDepth: 1, githubUser: '', telemetry: false }, projects: [], activity: [], manualAgents: [], manualSkills: [], ignoredPaths: [], petitions: [] }),
);

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });
}

function startServer(env: Record<string, string>): { child: ChildProcess; output: () => string; exited: Promise<number | null> } {
  let out = '';
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: ROOT,
    env: {
      PATH: process.env.PATH ?? '',
      HOME: process.env.HOME ?? os.homedir(),
      ARGUS_DATA_DIR: DATA_DIR,
      CLAUDE_CONFIG_DIR: CLAUDE_DIR,
      GITHUB_TOKEN: '',
      GITHUB_USER: '',
      NODE_ENV: 'development',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout!.on('data', (c: Buffer) => (out += c.toString('utf8')));
  child.stderr!.on('data', (c: Buffer) => (out += c.toString('utf8')));
  const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
  return { child, output: () => out, exited };
}

function get(port: number, p: string, headers: Record<string, string> = {}): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, headers: { host: `127.0.0.1:${port}`, ...headers } }, (r) => {
      let text = '';
      r.on('data', (c: Buffer) => (text += c.toString('utf8')));
      r.on('end', () => resolve({ status: r.statusCode ?? 0, text }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function waitForHealth(port: number, ms = 20_000): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const r = await get(port, '/api/health');
      if (r.status === 200) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`server on :${port} never became healthy`);
}

describe('binding', () => {
  test('refuses to start on a non-loopback ARGUS_HOST and names the opt-in', async () => {
    // 192.0.2.10 is TEST-NET-1 (RFC 5737): never a real local address, so even the current code can't expose anything.
    const port = await freePort();
    const srv = startServer({ ARGUS_HOST: '192.0.2.10', ARGUS_PORT: String(port) });
    const timer = setTimeout(() => srv.child.kill('SIGKILL'), 20_000);
    const code = await srv.exited;
    clearTimeout(timer);
    assert.notEqual(code, 0, 'the server must exit non-zero');
    assert.match(srv.output(), /ARGUS_ALLOW_NON_LOOPBACK/, `the refusal must name the opt-in env var; output was:\n${srv.output().slice(0, 600)}`);
  });
});

describe('dev server wiring (real server/index.ts on a free loopback port)', () => {
  let port: number;
  let srv: ReturnType<typeof startServer>;
  let token = '';

  before(async () => {
    port = await freePort();
    srv = startServer({ ARGUS_HOST: '127.0.0.1', ARGUS_PORT: String(port) });
    await waitForHealth(port);
  });

  after(async () => {
    if (srv && srv.child.exitCode === null) {
      srv.child.kill('SIGTERM');
      await srv.exited;
    }
  });

  test('refuses a rebinding Host', async () => {
    const r = await get(port, '/api/health', { host: `evil.example:${port}` });
    assert.equal(r.status, 403, `${r.status} ${r.text.slice(0, 120)}`);
  });

  test('refuses /api/state without a token', async () => {
    const r = await get(port, '/api/state');
    assert.equal(r.status, 401, `${r.status} ${r.text.slice(0, 120)}`);
  });

  test('hands the token to the dev UI through the bootstrap, and it opens the API from the Vite origin', async () => {
    const b = await get(port, '/api/bootstrap', { origin: 'http://localhost:5177', 'sec-fetch-site': 'same-origin' });
    assert.equal(b.status, 200, `${b.status} ${b.text.slice(0, 120)}`);
    token = JSON.parse(b.text).token;
    assert.ok(typeof token === 'string' && token.length >= 43, 'bootstrap token looks too short');
    const s = await get(port, '/api/state', { origin: 'http://localhost:5177', authorization: `Bearer ${token}` });
    assert.equal(s.status, 200, `${s.status}`);
  });

  test('never prints the token and never writes it to the data dir', () => {
    assert.ok(token, 'needs the bootstrap test to have run');
    assert.ok(!srv.output().includes(token), 'the server output contains the token');
    for (const f of fs.readdirSync(DATA_DIR)) {
      const full = path.join(DATA_DIR, f);
      if (fs.statSync(full).isFile()) assert.ok(!fs.readFileSync(full, 'utf8').includes(token), `${f} contains the token`);
    }
  });
});

describe('vite dev proxy', () => {
  test('proxies /api to the loopback API with changeOrigin so the Host check passes', async () => {
    const cfg = (await import('../vite.config.ts')).default as { server?: { proxy?: Record<string, unknown> } };
    const api = cfg.server?.proxy?.['/api'];
    assert.equal(typeof api, 'object', `the /api proxy must be an options object, got ${JSON.stringify(api)}`);
    const o = api as { target?: string; changeOrigin?: boolean };
    assert.match(String(o.target), /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(o.changeOrigin, true);
  });
});
