import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';

export const HOME = os.homedir();
export const IS_WIN = process.platform === 'win32';
export const ROOT = path.resolve(import.meta.dirname, '..');

export function expandHome(p: string): string {
  if (!p) return p;
  if (p === '~') return HOME;
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(HOME, p.slice(2));
  return p;
}

/** Comparable key for a filesystem path (case-insensitive on Windows, forward slashes). */
export function pathKey(p: string): string {
  let k = path.resolve(expandHome(p)).replace(/\\/g, '/').replace(/\/+$/, '');
  if (IS_WIN) k = k.toLowerCase();
  return k;
}

export function uid(prefix = ''): string {
  return prefix + randomUUID().replace(/-/g, '').slice(0, 10);
}

export const nowIso = () => new Date().toISOString();

export async function exists(p: string): Promise<boolean> {
  try {
    await fs.promises.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function isDir(p: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

export async function readDirSafe(p: string): Promise<fs.Dirent[]> {
  try {
    return await fs.promises.readdir(p, { withFileTypes: true });
  } catch {
    return [];
  }
}

export async function mtimeIso(p: string): Promise<string | undefined> {
  try {
    return (await fs.promises.stat(p)).mtime.toISOString();
  } catch {
    return undefined;
  }
}

/** Tiny .env loader so we don't need a dependency. Existing env vars win. */
export function loadDotEnv(file = path.join(ROOT, '.env')): void {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return;
  }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const [, key, raw] = m;
    const val = raw.replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

/** Run async jobs with a concurrency cap. */
export async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Memoize an async producer for `ttlMs`; `force` bypasses the cache. */
export function cached<T>(ttlMs: number, produce: () => Promise<T>) {
  let value: T | undefined;
  let at = 0;
  let inflight: Promise<T> | null = null;
  return async (force = false): Promise<T> => {
    if (!force && value !== undefined && Date.now() - at < ttlMs) return value;
    if (inflight) return inflight;
    inflight = produce()
      .then((v) => {
        value = v;
        at = Date.now();
        return v;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  };
}
