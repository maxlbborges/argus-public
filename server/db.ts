import fs from 'node:fs';
import path from 'node:path';
import type { ActivityEvent, Config, DbShape } from '../shared/types.ts';
import { ROOT, expandHome, nowIso, uid } from './util.ts';

export const DATA_DIR = process.env.TENSHU_DATA_DIR ? expandHome(process.env.TENSHU_DATA_DIR) : path.join(ROOT, 'data');
export const DB_FILE = path.join(DATA_DIR, 'db.json');
const SEED_FILE = path.join(ROOT, 'data', 'seed.json');

export const DEFAULT_CONFIG: Config = {
  operator: 'OPERATOR',
  corpName: 'KOKUSEKI',
  corpJp: '黒石',
  theme: 'kokuseki',
  scanRoots: ['~/Desktop', '~/Documents', '~/projects', '~/source/repos'],
  scanDepth: 2,
  extraAgentPaths: [],
  extraSkillPaths: [],
  githubUser: '',
  telemetry: true,
  bootSequence: true,
};

function emptyDb(): DbShape {
  return {
    version: 1,
    config: { ...DEFAULT_CONFIG },
    projects: [],
    activity: [],
    manualAgents: [],
    manualSkills: [],
    ignoredPaths: [],
  };
}

function normalize(db: Partial<DbShape>): DbShape {
  const base = emptyDb();
  const merged: DbShape = {
    ...base,
    ...db,
    config: { ...base.config, ...(db.config ?? {}) },
  } as DbShape;
  merged.projects = (merged.projects ?? []).map((p) => ({
    ...p,
    path: p.path ? expandHome(p.path) : p.path,
    tags: p.tags ?? [],
    tasks: p.tasks ?? [],
  }));
  return merged;
}

function load(): DbShape {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(DB_FILE)) {
    try {
      return normalize(JSON.parse(fs.readFileSync(DB_FILE, 'utf8')));
    } catch (err) {
      const backup = DB_FILE + '.corrupt-' + Date.now();
      fs.copyFileSync(DB_FILE, backup);
      console.error(`[db] could not parse ${DB_FILE}; backed up to ${backup}`, err);
    }
  }
  let seeded = emptyDb();
  if (fs.existsSync(SEED_FILE)) {
    const seed = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8')) as Partial<DbShape>;
    const stamp = nowIso();
    seeded = normalize({
      ...seed,
      projects: (seed.projects ?? []).map((p) => ({ ...p, createdAt: p.createdAt ?? stamp, updatedAt: p.updatedAt ?? stamp })),
    });
  }
  seeded.activity.unshift({ id: uid('ev_'), at: nowIso(), kind: 'system', message: 'Datastore initialised from seed' });
  write(seeded);
  return seeded;
}

function sleepSync(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function write(db: DbShape) {
  const json = JSON.stringify(db, null, 2);
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, json, 'utf8');
  // On Windows, rename over a file that antivirus / OneDrive / an editor has open can fail with EPERM/EBUSY.
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(tmp, DB_FILE);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') throw err;
      sleepSync(40 * (attempt + 1));
    }
  }
  // Last resort: write in place (not atomic, but never silently drops the change).
  fs.writeFileSync(DB_FILE, json, 'utf8');
  try {
    fs.unlinkSync(tmp);
  } catch {
    /* ignore */
  }
}

let db: DbShape = load();

export function getDb(): DbShape {
  return db;
}

/** Mutate the db and persist. */
export function mutate(fn: (d: DbShape) => void): DbShape {
  fn(db);
  write(db);
  return db;
}

export function log(kind: ActivityEvent['kind'], message: string, projectId?: string) {
  db.activity.unshift({ id: uid('ev_'), at: nowIso(), kind, message, projectId });
  if (db.activity.length > 400) db.activity.length = 400;
}

export function reload() {
  db = load();
}
