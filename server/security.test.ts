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
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

interface SecurityModule {
  generateToken(): string;
  assertLoopbackHost(host: string, env?: NodeJS.ProcessEnv): void;
  checkUpgrade(req: IncomingMessage, opts: { token: string; port: number; allowedOrigins: string[] }): boolean;
  writeTokenFile(token: string, dir?: string): void;
  removeTokenFile(dir?: string): void;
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
