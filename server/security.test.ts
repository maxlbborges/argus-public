/**
 * Ticket #4 "Harden the local API": pure security helpers (red phase, written before the implementation).
 *
 * CONTRACT for hephaestus: `server/security.ts` must export
 *
 *   generateToken(): string
 *     A fresh session token from crypto.randomBytes(32) (or more), base64url-encoded: >= 43 chars of [A-Za-z0-9_-].
 *     index.ts calls it once per server start. The token is never persisted and never logged.
 *
 *   assertLoopbackHost(host: string, env: NodeJS.ProcessEnv = process.env): void
 *     Returns quietly for loopback hosts ('127.0.0.1', 'localhost', '::1').
 *     Throws for anything else ('0.0.0.0', '::', '', LAN IPs, hostnames) UNLESS env.ARGUS_ALLOW_NON_LOOPBACK === '1'.
 *     The error message must name ARGUS_ALLOW_NON_LOOPBACK so the user knows how to opt in.
 *     index.ts calls it with the configured ARGUS_HOST before app.listen(), and exits non-zero when it throws.
 *
 *   checkUpgrade(req: IncomingMessage, opts: { token: string; port: number; allowedOrigins: string[] }): boolean
 *     Gate for WebSocket upgrades (the coming terminal, #5). Only reads req.headers.host, req.headers.origin, req.url.
 *     True only when ALL of:
 *       - Host is exactly `localhost:<port>` or `127.0.0.1:<port>`
 *       - Origin is present and in allowedOrigins (browsers always send Origin on WebSockets, and WebSockets are not
 *         covered by CORS, so a missing Origin is refused here)
 *       - the URL query parameter `token` equals opts.token (browsers can't set headers on WebSockets),
 *         compared in constant time; a wrong length must return false, never throw.
 *
 *   writeTokenFile(token: string, dir: string = ARGUS_TOKEN_DIR ?? ~/.argus): void
 *     How local agents (curl petitions, hooks) get the token. Creates `dir` with mode 0700 if missing, or tightens
 *     it to 0700 if it is looser. Writes `<dir>/token` with mode 0600 atomically (tmp file then rename), overwriting
 *     the previous token. The file holds the token only, no newline. Throws, creating nothing, if `dir` is inside
 *     the repo (that covers data/ and dist/); index.ts also refuses a dir inside ARGUS_DATA_DIR.
 *   removeTokenFile(dir: string = same default): void
 *     Deletes `<dir>/token`; best effort, never throws (index.ts calls it on SIGINT/SIGTERM).
 *   Tests only ever use temp dirs: the real ~/.argus is never touched.
 *
 * Round 2 (B1, several instances): the token file is PER PORT. When a `port` is passed the helpers use
 * `<dir>/token-<port>` instead of `<dir>/token`:
 *   writeTokenFile(token, dir, port?)   removeTokenFile(dir, port?)   readTokenFile(dir, port?): string ('' if absent)
 * index.ts always passes its port. Why per port rather than "fail the second start": two instances on different
 * ports can share ARGUS_TOKEN_DIR with no liveness/PID guessing, and the same port can never be held twice (the
 * second listen fails). Agents already know the port they call: `cat ~/.argus/token-7077`.
 * A symlinked dir that resolves into the repo is refused like a plain path.
 */
import { test, describe, before, after } from 'node:test';
import { Worker } from 'node:worker_threads';
import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

interface SecurityModule {
  generateToken(): string;
  assertLoopbackHost(host: string, env?: NodeJS.ProcessEnv): void;
  checkUpgrade(req: IncomingMessage, opts: { token: string; port: number; allowedOrigins: string[] }): boolean;
  writeTokenFile(token: string, dir?: string, port?: number): void;
  removeTokenFile(dir?: string, port?: number): void;
  readTokenFile(dir?: string, port?: number): string;
}

let sec: SecurityModule;
before(async () => {
  sec = (await import(new URL('./security.ts', import.meta.url).href)) as SecurityModule;
});

describe('generateToken', () => {
  test('is a long, header-safe random string', () => {
    const t = sec.generateToken();
    assert.equal(typeof t, 'string');
    assert.ok(t.length >= 43, `token should carry at least 32 random bytes (base64url >= 43 chars), got ${t.length} chars`);
    assert.match(t, /^[A-Za-z0-9_-]+$/, 'token must be base64url so it fits in a header and a URL query unescaped');
  });

  test('is different every time (one per server start)', () => {
    const seen = new Set(Array.from({ length: 200 }, () => sec.generateToken()));
    assert.equal(seen.size, 200);
  });
});

describe('assertLoopbackHost (binding)', () => {
  const noOptIn: NodeJS.ProcessEnv = {};

  for (const host of ['127.0.0.1', 'localhost', '::1']) {
    test(`allows loopback host ${host}`, () => {
      assert.doesNotThrow(() => sec.assertLoopbackHost(host, noOptIn));
    });
  }

  for (const host of ['0.0.0.0', '::', '', '192.168.1.20', '10.0.0.7', '172.16.4.2', 'my-laptop.local', '127.0.0.1.evil.example']) {
    test(`refuses non-loopback host ${JSON.stringify(host)} without the opt-in`, () => {
      assert.throws(() => sec.assertLoopbackHost(host, noOptIn), /ARGUS_ALLOW_NON_LOOPBACK/);
    });
  }

  test('ARGUS_ALLOW_NON_LOOPBACK=1 is the explicit opt-in', () => {
    assert.doesNotThrow(() => sec.assertLoopbackHost('0.0.0.0', { ARGUS_ALLOW_NON_LOOPBACK: '1' }));
    assert.doesNotThrow(() => sec.assertLoopbackHost('192.168.1.20', { ARGUS_ALLOW_NON_LOOPBACK: '1' }));
  });

  test('any other value of the opt-in does not count', () => {
    assert.throws(() => sec.assertLoopbackHost('0.0.0.0', { ARGUS_ALLOW_NON_LOOPBACK: '0' }), /ARGUS_ALLOW_NON_LOOPBACK/);
    assert.throws(() => sec.assertLoopbackHost('0.0.0.0', { ARGUS_ALLOW_NON_LOOPBACK: '' }), /ARGUS_ALLOW_NON_LOOPBACK/);
  });
});

describe('checkUpgrade (WebSocket gate)', () => {
  const PORT = 7077;
  const TOKEN = 'k3Y-Fixture_Token_For_Upgrade_Tests_0123456789abc'; // fake fixture, 49 chars
  const opts = { token: TOKEN, port: PORT, allowedOrigins: ['http://localhost:5177', 'http://127.0.0.1:5177'] };
  const upgrade = (h: { host?: string; origin?: string; url?: string }) =>
    ({
      headers: { ...(h.host !== undefined ? { host: h.host } : {}), ...(h.origin !== undefined ? { origin: h.origin } : {}), upgrade: 'websocket', connection: 'Upgrade' },
      url: h.url ?? '/',
    }) as unknown as IncomingMessage;
  const good = { host: `127.0.0.1:${PORT}`, origin: 'http://localhost:5177', url: `/api/terminal?token=${TOKEN}` };

  test('accepts a loopback Host, an allowed Origin and the right token', () => {
    assert.equal(sec.checkUpgrade(upgrade(good), opts), true);
    assert.equal(sec.checkUpgrade(upgrade({ ...good, host: `localhost:${PORT}`, origin: 'http://127.0.0.1:5177' }), opts), true);
  });

  test('refuses a missing token', () => {
    assert.equal(sec.checkUpgrade(upgrade({ ...good, url: '/api/terminal' }), opts), false);
    assert.equal(sec.checkUpgrade(upgrade({ ...good, url: '/api/terminal?token=' }), opts), false);
  });

  test('refuses a wrong token of the same length, a shorter one and a longer one (without throwing)', () => {
    const sameLen = TOKEN.slice(0, -1) + (TOKEN.endsWith('c') ? 'd' : 'c');
    for (const t of [sameLen, TOKEN.slice(0, 10), TOKEN + 'x', 'é'.repeat(TOKEN.length)]) {
      assert.equal(sec.checkUpgrade(upgrade({ ...good, url: `/api/terminal?token=${encodeURIComponent(t)}` }), opts), false);
    }
  });

  test('refuses a DNS-rebinding Host', () => {
    assert.equal(sec.checkUpgrade(upgrade({ ...good, host: 'evil.example' }), opts), false);
    assert.equal(sec.checkUpgrade(upgrade({ ...good, host: `evil.example:${PORT}` }), opts), false);
  });

  test('refuses a loopback Host on the wrong port', () => {
    assert.equal(sec.checkUpgrade(upgrade({ ...good, host: '127.0.0.1:9999' }), opts), false);
    assert.equal(sec.checkUpgrade(upgrade({ ...good, host: 'localhost' }), opts), false);
  });

  test('refuses a foreign, null or missing Origin', () => {
    assert.equal(sec.checkUpgrade(upgrade({ ...good, origin: 'https://evil.example' }), opts), false);
    assert.equal(sec.checkUpgrade(upgrade({ ...good, origin: 'http://localhost:9999' }), opts), false);
    assert.equal(sec.checkUpgrade(upgrade({ ...good, origin: 'null' }), opts), false);
    assert.equal(sec.checkUpgrade(upgrade({ host: good.host, url: good.url }), opts), false);
  });
});

describe('token file (how local agents get the token)', () => {
  const TOKEN_A = 'Fixture_Token_A_0123456789abcdefghijklmnopqrstuv'; // fake fixtures
  const TOKEN_B = 'Fixture_Token_B_0123456789abcdefghijklmnopqrstuv';
  const REPO = path.resolve(import.meta.dirname, '..');
  const NO_MODES = process.platform === 'win32' ? 'POSIX file modes (0700/0600) do not exist on Windows; ACLs are out of scope' : false;
  const mode = (p: string) => fs.statSync(p).mode & 0o777;
  let tmp: string;
  before(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'argus-token-file-'));
  });
  after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const fresh = (name: string) => path.join(tmp, name);

  test('creates the dir and writes the token only, no newline', () => {
    const dir = fresh('new');
    sec.writeTokenFile(TOKEN_A, dir);
    assert.equal(fs.readFileSync(path.join(dir, 'token'), 'utf8'), TOKEN_A);
  });

  test('modes: dir 0700, file 0600', { skip: NO_MODES }, () => {
    const dir = fresh('modes');
    sec.writeTokenFile(TOKEN_A, dir);
    assert.equal(mode(dir).toString(8), '700');
    assert.equal(mode(path.join(dir, 'token')).toString(8), '600');
  });

  test('an existing world-readable dir and token file get tightened', { skip: NO_MODES }, () => {
    const dir = fresh('loose');
    fs.mkdirSync(dir);
    fs.chmodSync(dir, 0o755);
    fs.writeFileSync(path.join(dir, 'token'), 'old');
    fs.chmodSync(path.join(dir, 'token'), 0o644);
    sec.writeTokenFile(TOKEN_A, dir);
    assert.equal(mode(dir).toString(8), '700');
    assert.equal(mode(path.join(dir, 'token')).toString(8), '600');
  });

  test('overwrites the previous token atomically, leaving no temp files behind', () => {
    const dir = fresh('rotate');
    sec.writeTokenFile(TOKEN_A, dir);
    sec.writeTokenFile(TOKEN_B, dir);
    assert.equal(fs.readFileSync(path.join(dir, 'token'), 'utf8'), TOKEN_B);
    assert.deepEqual(fs.readdirSync(dir), ['token']);
  });

  test('removeTokenFile deletes it, and a second call does not throw', () => {
    const dir = fresh('remove');
    sec.writeTokenFile(TOKEN_A, dir);
    sec.removeTokenFile(dir);
    assert.equal(fs.existsSync(path.join(dir, 'token')), false);
    assert.doesNotThrow(() => sec.removeTokenFile(dir));
  });

  test('refuses a dir inside the repo (data/, dist/ or anywhere under it) and creates nothing', () => {
    for (const dir of [path.join(REPO, 'data'), path.join(REPO, 'dist'), path.join(REPO, '.argus-token-gate-test')]) {
      const existed = fs.existsSync(dir);
      try {
        assert.throws(() => sec.writeTokenFile(TOKEN_A, dir), Error, `${dir} must be refused`);
        assert.equal(fs.existsSync(path.join(dir, 'token')), false, `${dir}/token was written`);
        if (!existed) assert.equal(fs.existsSync(dir), false, `${dir} was created`);
      } finally {
        fs.rmSync(path.join(dir, 'token'), { force: true });
        if (!existed) fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});

describe('token file, round 2', () => {
  const TOKEN_A = 'Fixture_Token_A_0123456789abcdefghijklmnopqrstuv'; // fake fixtures
  const TOKEN_B = 'Fixture_Token_B_0123456789abcdefghijklmnopqrstuv';
  const REPO = path.resolve(import.meta.dirname, '..');
  let tmp: string;
  before(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'argus-token-file-r2-'));
  });
  after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  test('per-port files: two ports share one dir without touching each other', () => {
    const dir = path.join(tmp, 'shared');
    sec.writeTokenFile(TOKEN_A, dir, 7077);
    sec.writeTokenFile(TOKEN_B, dir, 7078);
    assert.equal(fs.readFileSync(path.join(dir, 'token-7077'), 'utf8'), TOKEN_A);
    assert.equal(fs.readFileSync(path.join(dir, 'token-7078'), 'utf8'), TOKEN_B);
    assert.equal(fs.existsSync(path.join(dir, 'token')), false, 'a port-scoped write must not touch the plain `token` file');
    assert.equal(sec.readTokenFile(dir, 7077), TOKEN_A);
    sec.removeTokenFile(dir, 7078);
    assert.equal(fs.existsSync(path.join(dir, 'token-7078')), false);
    assert.equal(fs.readFileSync(path.join(dir, 'token-7077'), 'utf8'), TOKEN_A, 'removing one port deleted the other');
  });

  test('the write is atomic: a concurrent reader never sees a missing, empty or partial token', async () => {
    const dir = path.join(tmp, 'atomic');
    sec.writeTokenFile(TOKEN_A, dir);
    const file = path.join(dir, 'token');
    const stop = new Int32Array(new SharedArrayBuffer(4));
    const reader = new Worker(
      `const { workerData, parentPort } = require('node:worker_threads');
       const fs = require('node:fs');
       const stop = new Int32Array(workerData.stop);
       const bad = []; let reads = 0;
       parentPort.postMessage('ready');
       while (Atomics.load(stop, 0) === 0) {
         let c; try { c = fs.readFileSync(workerData.file, 'utf8'); } catch (e) { c = 'ERR:' + e.code; }
         reads++;
         if (c !== workerData.a && c !== workerData.b && bad.length < 5) bad.push(c.startsWith('ERR:') ? c : 'len ' + c.length);
       }
       parentPort.postMessage({ reads, bad });`,
      { eval: true, workerData: { file, a: TOKEN_A, b: TOKEN_B, stop: stop.buffer } },
    );
    const ready = new Promise<void>((r) => reader.once('message', () => r()));
    await ready;
    const done = new Promise<{ reads: number; bad: string[] }>((r) => reader.on('message', (m) => r(m)));
    for (let i = 0; i < 1500; i++) sec.writeTokenFile(i % 2 ? TOKEN_A : TOKEN_B, dir);
    Atomics.store(stop, 0, 1);
    const result = await done;
    await reader.terminate();
    assert.ok(result.reads > 0, 'the reader never ran');
    assert.deepEqual(result.bad, [], `torn reads seen (of ${result.reads})`);
  });

  test('a symlinked dir that points into the repo is refused, and nothing lands in the repo', { skip: process.platform === 'win32' ? 'symlinks need extra privileges on Windows' : false }, () => {
    const target = path.join(REPO, 'data');
    const link = path.join(tmp, 'sneaky-link');
    fs.symlinkSync(target, link, 'dir');
    const before = fs.readdirSync(target).sort();
    try {
      assert.throws(() => sec.writeTokenFile(TOKEN_A, link), Error);
      assert.throws(() => sec.writeTokenFile(TOKEN_A, link, 7077), Error);
      assert.deepEqual(fs.readdirSync(target).sort(), before, 'a token file appeared inside the repo');
    } finally {
      for (const f of fs.readdirSync(target)) if (!before.includes(f)) fs.rmSync(path.join(target, f), { force: true });
    }
  });
});
