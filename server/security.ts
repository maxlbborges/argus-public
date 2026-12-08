/**
 * Security primitives for the local API (ticket #4): session token, loopback binding, request gates and the
 * token file that local agents read. Pure helpers; server/app.ts and server/index.ts wire them in.
 *
 * The token is a secret: never log it, never persist it anywhere but the 0600 token file, never echo it in an error.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import { ROOT, expandHome, IS_WIN } from './util.ts';

/** Shortest token createApp accepts. generateToken() gives 43 chars (32 random bytes). */
export const MIN_TOKEN_LENGTH = 32;

/** A fresh session token: 32 random bytes, base64url (43 chars, header- and URL-safe). One per server start. */
export function generateToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

/**
 * Constant-time string equality. Both sides are hashed first, so the comparison takes the same time whatever the
 * lengths or bytes are (timingSafeEqual itself throws on a length mismatch and would leak the length).
 */
export function safeEqual(given: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(given, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b) && given.length === expected.length;
}

// ---------- binding ----------

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

/** Throws unless `host` is loopback, or the user explicitly opted in with ARGUS_ALLOW_NON_LOOPBACK=1. */
export function assertLoopbackHost(host: string, env: NodeJS.ProcessEnv = process.env): void {
  if (LOOPBACK_HOSTS.has(host.trim().toLowerCase())) return;
  if (env.ARGUS_ALLOW_NON_LOOPBACK === '1') return;
  throw new Error(
    `Refusing to bind ARGUS to ${JSON.stringify(host)}: the API only listens on loopback (127.0.0.1, localhost, ::1). ` +
      'Set ARGUS_ALLOW_NON_LOOPBACK=1 to override (not recommended: use an SSH tunnel instead).',
  );
}

// ---------- request gates (shared by the HTTP middleware and the WebSocket upgrade) ----------

export interface GateOptions {
  token: string;
  port: number;
  allowedOrigins: string[];
}

/** Host must be exactly localhost:<port> or 127.0.0.1:<port>. Anything else may be a DNS-rebinding attack. */
export function hostAllowed(host: string | undefined, port: number): boolean {
  if (!host) return false;
  const h = host.toLowerCase();
  return h === `localhost:${port}` || h === `127.0.0.1:${port}`;
}

/** An Origin header, when present, must be one of the UI's exact origins ('null' never is). */
export function originAllowed(origin: string | undefined, allowedOrigins: string[]): boolean {
  if (origin === undefined) return true;
  return allowedOrigins.includes(origin);
}

/** The token from `Authorization: Bearer <token>`, or '' when the header is missing or uses another scheme. */
export function bearerToken(header: string | undefined): string {
  if (!header) return '';
  const m = /^Bearer[ ]+(\S+)[ ]*$/i.exec(header);
  return m ? m[1] : '';
}

/**
 * Gate for WebSocket upgrades. Browsers can't set headers on a WebSocket, so the token travels as `?token=`, and
 * WebSockets aren't covered by CORS, so an Origin is required here (browsers always send one).
 */
export function checkUpgrade(req: IncomingMessage, opts: GateOptions): boolean {
  try {
    if (!hostAllowed(req.headers.host, opts.port)) return false;
    const origin = req.headers.origin;
    if (!origin || !originAllowed(origin, opts.allowedOrigins)) return false;
    const given = new URL(req.url ?? '/', 'http://localhost').searchParams.get('token') ?? '';
    return given.length > 0 && safeEqual(given, opts.token);
  } catch {
    return false;
  }
}

// ---------- token file (how local agents, curl and hooks get the token) ----------

export const TOKEN_FILE_NAME = 'token';

/** `token-<port>` when a port is given (one file per instance, so instances never clobber each other), else `token`. */
export function tokenFileName(port?: number): string {
  if (port === undefined) return TOKEN_FILE_NAME;
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error('token file: invalid port');
  return `${TOKEN_FILE_NAME}-${port}`;
}

/** `<dir>/token[-<port>]`, absolute. */
export function tokenFilePath(dir: string = defaultTokenDir(), port?: number): string {
  return path.join(path.resolve(expandHome(dir)), tokenFileName(port));
}

export function defaultTokenDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.resolve(env.ARGUS_TOKEN_DIR ? expandHome(env.ARGUS_TOKEN_DIR) : path.join(os.homedir(), '.argus'));
}

/** Absolute path with symlinks resolved for the part that exists (so a symlink can't smuggle a path in or out). */
export function realPathish(p: string): string {
  let cur = path.resolve(p);
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(cur), ...rest);
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return path.join(cur, ...rest);
      rest.unshift(path.basename(cur));
      cur = parent;
    }
  }
}

/** True when `child` is `parent` or anywhere below it (symlinks resolved, case-insensitive on Windows). */
export function isInside(child: string, parent: string): boolean {
  const norm = (p: string) => (IS_WIN ? realPathish(p).toLowerCase() : realPathish(p));
  const rel = path.relative(norm(parent), norm(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Writes `<dir>/token-<port>` (or `<dir>/token` without a port; mode 0600, token only, no newline) atomically, creating `dir` with mode 0700 or tightening it.
 * Throws, creating nothing, when `dir` is inside the repo (data/, dist/, anywhere): the token must never be committed
 * or served. Also refuses a `dir` that isn't a directory or belongs to another user.
 */
export function writeTokenFile(token: string, dir: string = defaultTokenDir(), port?: number): void {
  if (!/^[A-Za-z0-9_-]{32,}$/.test(token)) throw new Error('writeTokenFile: refusing a malformed token');
  const name = tokenFileName(port);
  const abs = path.resolve(expandHome(dir));
  if (isInside(abs, ROOT)) throw new Error(`Refusing to write the ARGUS token inside the repo (${abs}). Point ARGUS_TOKEN_DIR elsewhere.`);

  fs.mkdirSync(abs, { recursive: true, mode: 0o700 });
  const st = fs.statSync(abs);
  if (!st.isDirectory()) throw new Error(`ARGUS token dir is not a directory: ${abs}`);
  if (!IS_WIN) {
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) {
      throw new Error(`ARGUS token dir belongs to another user: ${abs}`);
    }
    if ((st.mode & 0o777) !== 0o700) fs.chmodSync(abs, 0o700);
  }

  const target = path.join(abs, name);
  const tmp = path.join(abs, `.${name}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  let fd: number | undefined;
  try {
    // 'wx' = O_CREAT|O_EXCL: never follows or reuses an existing file (or symlink) at the temp path
    fd = fs.openSync(tmp, 'wx', 0o600);
    if (!IS_WIN) fs.fchmodSync(fd, 0o600); // umask can only remove bits, but be explicit
    fs.writeSync(fd, token);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmp, target);
  } catch (e) {
    if (fd !== undefined) fs.closeSync(fd);
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

/** Best-effort delete of `<dir>/token[-<port>]`; never throws. */
export function removeTokenFile(dir: string = defaultTokenDir(), port?: number): void {
  try {
    fs.unlinkSync(tokenFilePath(dir, port));
  } catch {
    /* already gone, or not ours to remove */
  }
}

/** The token currently in `<dir>/token[-<port>]`, or '' when absent or unreadable. */
export function readTokenFile(dir: string = defaultTokenDir(), port?: number): string {
  try {
    return fs.readFileSync(tokenFilePath(dir, port), 'utf8');
  } catch {
    return '';
  }
}
