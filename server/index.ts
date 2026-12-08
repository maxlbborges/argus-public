/**
 * Entry point: checks the binding, makes a per-start session token, builds the app (server/app.ts), listens on
 * loopback, and only then writes the token file (<ARGUS_TOKEN_DIR>/token-<port>) for local agents. Never prints the token.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, DB_FILE } from './db.ts';
import { CLAUDE_DIR } from './claude.ts';
import { createApp } from './app.ts';
import { assertLoopbackHost, defaultTokenDir, generateToken, isInside, readTokenFile, removeTokenFile, tokenFilePath, writeTokenFile } from './security.ts';
import { ROOT, loadDotEnv } from './util.ts';

loadDotEnv();
const PORT = Number(process.env.ARGUS_PORT ?? 7077);
const HOST = process.env.ARGUS_HOST ?? '127.0.0.1'; // local only by default
const UI_PORT = Number(process.env.ARGUS_UI_PORT ?? 5177);
const PROD = process.env.NODE_ENV === 'production';

function fail(message: string): never {
  console.error(`\n  ARGUS refused to start: ${message}\n`);
  process.exit(1);
}

try {
  assertLoopbackHost(HOST);
} catch (e) {
  fail((e as Error).message);
}
if (!Number.isInteger(PORT) || PORT <= 0 || PORT > 65535) fail(`invalid ARGUS_PORT ${JSON.stringify(process.env.ARGUS_PORT)}`);
if (!Number.isInteger(UI_PORT) || UI_PORT <= 0 || UI_PORT > 65535) fail(`invalid ARGUS_UI_PORT ${JSON.stringify(process.env.ARGUS_UI_PORT)}`);

const TOKEN_DIR = defaultTokenDir();
if (isInside(TOKEN_DIR, DATA_DIR)) fail(`ARGUS_TOKEN_DIR (${TOKEN_DIR}) is inside the data dir (${DATA_DIR}). Point it elsewhere.`);
if (isInside(TOKEN_DIR, ROOT)) fail(`ARGUS_TOKEN_DIR (${TOKEN_DIR}) is inside the repo (${ROOT}). Point it elsewhere.`);

// One file per port (token-<port>), written only once this instance really owns the port, and removed on the way
// out only while it still holds this instance's token. A start that fails to listen never touches any token file.
const token = generateToken();
let tokenWritten = false;
let cleaned = false;
function cleanup() {
  if (cleaned || !tokenWritten) return;
  cleaned = true;
  if (readTokenFile(TOKEN_DIR, PORT) === token) removeTokenFile(TOKEN_DIR, PORT);
}

const dist = path.join(ROOT, 'dist');
const origins = PROD ? [`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`] : [`http://localhost:${UI_PORT}`, `http://127.0.0.1:${UI_PORT}`];
if (PROD && !fs.existsSync(path.join(dist, 'index.html'))) console.warn('  (no built UI in dist/: run `npm run build` first)');

const app = createApp({
  token,
  port: PORT,
  allowedOrigins: origins,
  dev: !PROD,
  distDir: PROD && fs.existsSync(dist) ? dist : undefined,
});

// Express 5 passes a listen error (EADDRINUSE, EACCES…) to this callback instead of throwing.
const server = app.listen(PORT, HOST, (err?: NodeJS.ErrnoException) => {
  if (err) {
    fail(err.code === 'EADDRINUSE' ? `port ${PORT} on ${HOST} is already in use (is ARGUS already running?)` : `could not listen on ${HOST}:${PORT}: ${err.message}`);
  }
  try {
    writeTokenFile(token, TOKEN_DIR, PORT);
    tokenWritten = true;
  } catch (e) {
    server.close();
    fail(`could not write the token file in ${TOKEN_DIR}: ${(e as Error).message}`);
  }
  const mode = PROD ? `http://localhost:${PORT}` : `API only (UI on http://localhost:${UI_PORT})`;
  console.log(`\n  👁  ARGUS is awake — ${mode}`);
  console.log(`  datastore: ${DB_FILE}`);
  console.log(`  token file: ${tokenFilePath(TOKEN_DIR, PORT)} (new every start)`);
  console.log(`  claude dir: ${CLAUDE_DIR}${fs.existsSync(CLAUDE_DIR) ? '' : ' (not found)'}\n`);
});

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(sig, () => {
    cleanup();
    server.close();
    server.closeAllConnections();
    process.exit(0);
  });
}
process.on('exit', cleanup);
