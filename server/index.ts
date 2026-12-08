/**
 * Entry point: checks the binding, makes a per-start session token, writes the token file for local agents,
 * builds the app (server/app.ts) and listens on loopback. The token is never printed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, DB_FILE } from './db.ts';
import { CLAUDE_DIR } from './claude.ts';
import { createApp } from './app.ts';
import { assertLoopbackHost, defaultTokenDir, generateToken, isInside, readTokenFile, removeTokenFile, writeTokenFile } from './security.ts';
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

const token = generateToken();
try {
  writeTokenFile(token, TOKEN_DIR);
} catch (e) {
  fail(`could not write the token file in ${TOKEN_DIR}: ${(e as Error).message}`);
}

/** Remove the token file on the way out, unless a newer ARGUS instance has already replaced it with its own. */
let cleaned = false;
function cleanup() {
  if (cleaned) return;
  cleaned = true;
  if (readTokenFile(TOKEN_DIR) === token) removeTokenFile(TOKEN_DIR);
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

const server = app.listen(PORT, HOST, () => {
  const mode = PROD ? `http://localhost:${PORT}` : `API only (UI on http://localhost:${UI_PORT})`;
  console.log(`\n  👁  ARGUS is awake — ${mode}`);
  console.log(`  datastore: ${DB_FILE}`);
  console.log(`  token file: ${path.join(TOKEN_DIR, 'token')} (new every start)`);
  console.log(`  claude dir: ${CLAUDE_DIR}${fs.existsSync(CLAUDE_DIR) ? '' : ' (not found)'}\n`);
});

server.on('error', (e: NodeJS.ErrnoException) => {
  cleanup();
  fail(e.code === 'EADDRINUSE' ? `port ${PORT} on ${HOST} is already in use` : `could not listen on ${HOST}:${PORT}: ${e.message}`);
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
