import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import express, { type Request, type Response, type NextFunction } from 'express';
import { THEME_IDS, type Config, type ManualUnit, type Petition, type Priority, type Project, type ProjectStatus, type StatePayload, type SystemInfo, type Task, type TaskStatus } from '../shared/types.ts';
import { DB_FILE, getDb, log, mutate } from './db.ts';
import { discoverProjects, probePath } from './scan.ts';
import { CLAUDE_DIR, scanUnits } from './claude.ts';
import { readTelemetry } from './telemetry.ts';
import { readLive } from './live.ts';
import { prChecks } from './checks.ts';
import { prLinks } from '../shared/github.ts';
import { fetchGithub } from './github.ts';
import { ROOT, cached, expandHome, isDir, loadDotEnv, nowIso, pathKey, uid } from './util.ts';

loadDotEnv();
// ARGUS_* wins; the old TENSHU_* names still work so an existing .env keeps running.
const PORT = Number(process.env.ARGUS_PORT ?? process.env.TENSHU_PORT ?? 7077);
const HOST = process.env.ARGUS_HOST ?? process.env.TENSHU_HOST ?? '127.0.0.1'; // local only by default
const STARTED = Date.now();

const app = express();
app.use(express.json({ limit: '1mb' }));

// ---------- helpers ----------

const STATUSES: ProjectStatus[] = ['active', 'queued', 'paused', 'done'];
const PRIORITIES: Priority[] = ['p0', 'p1', 'p2', 'p3'];
const TASK_STATUSES: TaskStatus[] = ['todo', 'doing', 'done'];

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const pick = <T extends string>(v: unknown, allowed: T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
const text = (v: unknown, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const tags = (v: unknown) =>
  (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map((t) => String(t).trim().toLowerCase()).filter(Boolean).slice(0, 12);

function findProject(id: string): Project {
  const p = getDb().projects.find((x) => x.id === id);
  if (!p) throw new HttpError(404, 'Labor not found');
  return p;
}

function codenameFor(name: string): string {
  const word = name.replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).filter(Boolean)[0] ?? 'ERGON';
  return word.toUpperCase().slice(0, 14);
}

function systemInfo(): SystemInfo {
  return {
    hostname: os.hostname(),
    platform: `${os.type()} ${os.release()}`,
    home: os.homedir(),
    node: process.version,
    uptimeSec: Math.round((Date.now() - STARTED) / 1000),
    claudeDir: CLAUDE_DIR,
    claudeDirFound: fs.existsSync(CLAUDE_DIR),
    dataFile: DB_FILE,
  };
}

const wrap =
  (fn: (req: Request, res: Response) => unknown | Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

// ---------- cached sources ----------

const discovered = cached(60_000, () => {
  const { scanRoots, scanDepth } = getDb().config;
  return discoverProjects(scanRoots, scanDepth);
});

const telemetry = cached(5 * 60_000, () => readTelemetry(getDb().config.telemetry));
const github = cached(5 * 60_000, () => fetchGithub(getDb().config.githubUser));
/** Polled every few seconds by the UI; a short cache keeps several open tabs cheap. */
const live = cached(2_000, () => (getDb().config.telemetry ? readLive() : Promise.resolve({ agents: [], sessions: [], relics: [] })));

const units = cached(30_000, async () => {
  const db = getDb();
  const disc = await discovered();
  const dirs = new Map<string, { path: string; name: string }>();
  for (const d of disc) dirs.set(pathKey(d.path), { path: d.path, name: d.name });
  for (const p of db.projects) if (p.path) dirs.set(pathKey(p.path), { path: expandHome(p.path), name: p.name });
  const scanned = await scanUnits({
    projectDirs: [...dirs.values()],
    extraAgentPaths: db.config.extraAgentPaths,
    extraSkillPaths: db.config.extraSkillPaths,
  });
  return scanned;
});

function invalidate() {
  void discovered(true).catch(() => {});
}

// ---------- routes: state ----------

app.get(
  '/api/state',
  wrap((_req, res) => {
    const db = getDb();
    const payload: StatePayload = {
      config: db.config,
      projects: db.projects,
      activity: db.activity.slice(0, 150),
      manualAgents: db.manualAgents,
      manualSkills: db.manualSkills,
      ignoredPaths: db.ignoredPaths,
      petitions: db.petitions,
      system: systemInfo(),
    };
    res.json(payload);
  }),
);

app.put(
  '/api/config',
  wrap((req, res) => {
    const b = req.body as Partial<Config>;
    const strList = (v: unknown) => (Array.isArray(v) ? v.map((s) => String(s).trim()).filter(Boolean).slice(0, 30) : undefined);
    const before = JSON.stringify(getDb().config);
    const changed: string[] = [];
    mutate((db) => {
      const c = db.config;
      const set = <K extends keyof Config>(k: K, v: Config[K] | undefined) => {
        if (v === undefined || JSON.stringify(c[k]) === JSON.stringify(v)) return;
        c[k] = v;
        changed.push(k);
      };
      if (typeof b.operator === 'string') set('operator', text(b.operator, 40) || c.operator);
      if (typeof b.realm === 'string') set('realm', text(b.realm, 24).toUpperCase() || c.realm);
      if (typeof b.realmGr === 'string') set('realmGr', text(b.realmGr, 16));
      if (THEME_IDS.includes(b.theme as Config['theme'])) set('theme', b.theme);
      set('scanRoots', strList(b.scanRoots));
      if (typeof b.scanDepth === 'number' && Number.isFinite(b.scanDepth)) set('scanDepth', Math.max(1, Math.min(5, Math.round(b.scanDepth))));
      set('extraAgentPaths', strList(b.extraAgentPaths));
      set('extraSkillPaths', strList(b.extraSkillPaths));
      if (typeof b.githubUser === 'string') set('githubUser', text(b.githubUser, 60));
      if (typeof b.telemetry === 'boolean') set('telemetry', b.telemetry);
      if (typeof b.bootSequence === 'boolean') set('bootSequence', b.bootSequence);
      if (typeof b.petitionGreenOnly === 'boolean') set('petitionGreenOnly', b.petitionGreenOnly);
      if (Array.isArray(b.guild))
        set(
          'guild',
          b.guild
            .map((g) => ({
              name: text((g as { name?: unknown })?.name, 60).toLowerCase(),
              role: text((g as { role?: unknown })?.role, 40),
              ...((g as { session?: unknown })?.session === true ? { session: true } : {}),
            }))
            .filter((g) => g.name)
            .slice(0, 20),
        );
      if (changed.length === 1 && changed[0] === 'theme') log('system', `Glaze changed → ${c.theme.toUpperCase()}`);
      else if (changed.length) log('system', `Forge settings recast: ${changed.join(', ')}`);
    });
    // Only re-index when something that affects scanning changed (a theme switch shouldn't trigger a sweep).
    if (JSON.stringify(getDb().config) !== before && changed.some((k) => k !== 'theme' && k !== 'bootSequence' && k !== 'petitionGreenOnly')) {
      void discovered(true).catch(() => {});
      void units(true).catch(() => {});
      void telemetry(true).catch(() => {});
      void github(true).catch(() => {});
    }
    res.json({ config: getDb().config, changed });
  }),
);

/** Which scan roots exist on disk and how many projects each one yielded. */
async function rootReport() {
  const list = await discovered();
  return Promise.all(
    getDb().config.scanRoots.map(async (root) => {
      const abs = path.resolve(expandHome(root));
      const exists = await isDir(abs);
      const key = pathKey(abs) + '/';
      return { root, path: abs, exists, found: list.filter((d) => pathKey(d.path).startsWith(key)).length };
    }),
  );
}

app.get('/api/roots', wrap(async (_req, res) => res.json(await rootReport())));

/** Full re-index of every source, returning a report the UI can show. */
app.post(
  '/api/sweep',
  wrap(async (_req, res) => {
    const started = Date.now();
    const [disc, u, t, gh] = await Promise.all([
      discovered(true),
      units(true),
      telemetry(true),
      github(true).catch((e: Error) => ({ configured: true, authenticated: false, repos: [], error: e.message })),
    ]);
    const roots = await rootReport();
    const report = {
      ms: Date.now() - started,
      roots,
      discovered: disc.length,
      agents: u.agents.length + getDb().manualAgents.length,
      skills: u.skills.length + getDb().manualSkills.length,
      transcripts: t.scannedFiles,
      github: gh.configured ? (gh.error ? `error: ${gh.error}` : `${gh.repos.length} repos`) : 'not configured',
      claudeDirFound: fs.existsSync(CLAUDE_DIR),
    };
    mutate(() => log('scan', `Survey: ${report.discovered} repos · ${report.agents} agents · ${report.skills} skills · ${report.ms}ms`));
    res.json(report);
  }),
);

// ---------- routes: projects ----------

app.post(
  '/api/projects',
  wrap((req, res) => {
    const b = req.body ?? {};
    const name = text(b.name, 120);
    if (!name) throw new HttpError(400, 'name is required');
    const stamp = nowIso();
    const project: Project = {
      id: uid('prj_'),
      name,
      codename: text(b.codename, 40).toUpperCase() || codenameFor(name),
      description: text(b.description),
      status: pick(b.status, STATUSES, 'queued'),
      priority: pick(b.priority, PRIORITIES, 'p2'),
      tags: tags(b.tags),
      path: text(b.path, 500) ? expandHome(text(b.path, 500)) : undefined,
      repo: text(b.repo, 200) || undefined,
      nextAction: text(b.nextAction, 300) || undefined,
      tasks: [],
      source: pick(b.source, ['manual', 'scan', 'github', 'seed'], 'manual'),
      createdAt: stamp,
      updatedAt: stamp,
    };
    mutate((db) => {
      db.projects.push(project);
      log('project', `Labor ${project.codename} begun — ${project.name}`, project.id);
    });
    invalidate();
    res.status(201).json(project);
  }),
);

app.patch(
  '/api/projects/:id',
  wrap((req, res) => {
    const p = findProject(req.params.id as string);
    const b = req.body ?? {};
    mutate(() => {
      const before = p.status;
      if ('name' in b) p.name = text(b.name, 120) || p.name;
      if ('codename' in b) p.codename = text(b.codename, 40).toUpperCase() || p.codename;
      if ('description' in b) p.description = text(b.description);
      if ('status' in b) p.status = pick(b.status, STATUSES, p.status);
      if ('priority' in b) p.priority = pick(b.priority, PRIORITIES, p.priority);
      if ('tags' in b) p.tags = tags(b.tags);
      if ('path' in b) p.path = text(b.path, 500) ? expandHome(text(b.path, 500)) : undefined;
      if ('repo' in b) p.repo = text(b.repo, 200) || undefined;
      if ('nextAction' in b) p.nextAction = text(b.nextAction, 300) || undefined;
      p.updatedAt = nowIso();
      if (before !== p.status) log('project', `${p.codename} status ${before.toUpperCase()} → ${p.status.toUpperCase()}`, p.id);
      else log('project', `${p.codename} scroll amended`, p.id);
    });
    if ('path' in b) invalidate();
    res.json(p);
  }),
);

app.delete(
  '/api/projects/:id',
  wrap((req, res) => {
    const p = findProject(req.params.id as string);
    mutate((db) => {
      db.projects = db.projects.filter((x) => x.id !== p.id);
      log('project', `${p.codename} returned to the earth`);
    });
    res.status(204).end();
  }),
);

app.post(
  '/api/projects/:id/tasks',
  wrap((req, res) => {
    const p = findProject(req.params.id as string);
    const title = text(req.body?.title, 300);
    if (!title) throw new HttpError(400, 'title is required');
    const task: Task = {
      id: uid('tsk_'),
      title,
      status: pick(req.body?.status, TASK_STATUSES, 'todo'),
      priority: pick(req.body?.priority, PRIORITIES, 'p2'),
      createdAt: nowIso(),
    };
    mutate(() => {
      p.tasks.push(task);
      p.updatedAt = nowIso();
      log('task', `${p.codename} · new trial: ${task.title}`, p.id);
    });
    res.status(201).json(task);
  }),
);

app.patch(
  '/api/projects/:id/tasks/:taskId',
  wrap((req, res) => {
    const p = findProject(req.params.id as string);
    const t = p.tasks.find((x) => x.id === req.params.taskId);
    if (!t) throw new HttpError(404, 'Trial not found');
    const b = req.body ?? {};
    mutate(() => {
      if ('title' in b) t.title = text(b.title, 300) || t.title;
      if ('priority' in b) t.priority = pick(b.priority, PRIORITIES, t.priority);
      if ('status' in b) {
        const next = pick(b.status, TASK_STATUSES, t.status);
        if (next !== t.status) {
          t.status = next;
          t.doneAt = next === 'done' ? nowIso() : undefined;
          log('task', `${p.codename} · ${next === 'done' ? 'trial won' : next === 'doing' ? 'trial taken up' : 'trial set aside'}: ${t.title}`, p.id);
        }
      }
      p.updatedAt = nowIso();
    });
    res.json(t);
  }),
);

app.delete(
  '/api/projects/:id/tasks/:taskId',
  wrap((req, res) => {
    const p = findProject(req.params.id as string);
    mutate(() => {
      p.tasks = p.tasks.filter((x) => x.id !== req.params.taskId);
      p.updatedAt = nowIso();
    });
    res.status(204).end();
  }),
);

// ---------- routes: discovery ----------

app.get(
  '/api/discovered',
  wrap(async (req, res) => {
    const list = await discovered(req.query.refresh === '1');
    const db = getDb();
    const tracked = new Map(db.projects.filter((p) => p.path).map((p) => [pathKey(p.path!), p.id]));
    const ignored = new Set(db.ignoredPaths.map(pathKey));
    // Also probe tracked projects that live outside the scan roots so their git signals show up.
    const known = new Set(list.map((d) => pathKey(d.path)));
    const extra = await Promise.all(
      db.projects.filter((p) => p.path && !known.has(pathKey(p.path))).map((p) => probePath(p.path!)),
    );
    const all = [...list, ...extra.filter((x): x is NonNullable<typeof x> => !!x)];
    res.json(
      all
        .filter((d) => !ignored.has(pathKey(d.path)))
        .map((d) => ({ ...d, trackedBy: tracked.get(pathKey(d.path)) })),
    );
  }),
);

app.post(
  '/api/discovered/ignore',
  wrap((req, res) => {
    const p = text(req.body?.path, 500);
    if (!p) throw new HttpError(400, 'path is required');
    mutate((db) => {
      if (!db.ignoredPaths.some((x) => pathKey(x) === pathKey(p))) db.ignoredPaths.push(p);
    });
    res.json({ ok: true });
  }),
);

app.post(
  '/api/discovered/unignore',
  wrap((_req, res) => {
    mutate((db) => {
      db.ignoredPaths = [];
    });
    res.json({ ok: true });
  }),
);

// ---------- routes: agents / skills ----------

function withUsage<T extends { name: string; owner?: string; scope: string; usage?: unknown }>(
  items: T[],
  stats: Record<string, { count: number; last?: string }>,
): T[] {
  const lower = new Map(Object.entries(stats).map(([k, v]) => [k.toLowerCase(), v]));
  return items.map((it) => {
    const keys = [it.name, it.owner ? `${it.owner}:${it.name}` : ''].filter(Boolean).map((k) => k.toLowerCase());
    const hit = keys.map((k) => lower.get(k)).find(Boolean);
    return hit ? { ...it, usage: hit } : it;
  });
}

/**
 * Credit runs to heroes and remember each hero's latest task.
 * A run launched as a hero's own type ("themis") is already counted by withUsage(). A run launched as a generic
 * agent (e.g. "general-purpose") whose description names a hero as a whole word ("Themis runs the test suite")
 * counts for that hero, preferring project-scoped heroes. Same rule as heroForLive() in the UI.
 * Either way, the newest matching run's description becomes the hero's `lastTask`.
 */
function creditNamedRuns<T extends { name: string; scope: string; usage?: { count: number; last?: string }; lastTask?: { description: string; at: string; cwd?: string } }>(
  items: T[],
  runs: { agentType: string; description: string; at: string; cwd?: string }[],
): T[] {
  const byName = new Map(items.map((i) => [i.name.toLowerCase(), i]));
  const extra = new Map<T, { count: number; last?: string }>();
  const lastTask = new Map<T, { description: string; at: string; cwd?: string }>();
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matchers = items.filter((i) => i.name.length >= 3).map((i) => ({ i, re: new RegExp(`\\b${esc(i.name.toLowerCase())}\\b`) }));
  const remember = (i: T, r: { description: string; at: string; cwd?: string }) => {
    if (!r.description) return;
    const prev = lastTask.get(i);
    if (!prev || r.at > prev.at) lastTask.set(i, { description: r.description, at: r.at, cwd: r.cwd });
  };
  for (const r of runs) {
    const own = byName.get(r.agentType.toLowerCase());
    if (own) {
      remember(own, r); // already counted under its own name
      continue;
    }
    const desc = r.description.toLowerCase();
    const hit = matchers.filter((m) => m.re.test(desc)).sort((a, b) => (a.i.scope === 'project' ? 0 : 1) - (b.i.scope === 'project' ? 0 : 1))[0];
    if (!hit) continue;
    remember(hit.i, r);
    const cur = extra.get(hit.i) ?? { count: 0 };
    cur.count++;
    if (!cur.last || r.at > cur.last) cur.last = r.at;
    extra.set(hit.i, cur);
  }
  return items.map((i) => {
    const e = extra.get(i);
    const t = lastTask.get(i);
    if (!e && !t) return i;
    const base = i.usage ?? { count: 0 };
    const usage = e ? { count: base.count + e.count, last: [base.last, e.last].filter(Boolean).sort().pop() } : i.usage;
    return { ...i, usage, ...(t ? { lastTask: t } : {}) };
  });
}

const manualToAgent = (m: ManualUnit) => ({
  id: `manual:${m.id}`, name: m.name, description: m.description, tools: [], scope: 'manual' as const, owner: m.origin, format: 'manual' as const, modifiedAt: m.createdAt,
});
const manualToSkill = (m: ManualUnit) => ({
  id: `manual:${m.id}`, name: m.name, description: m.description, scope: 'manual' as const, owner: m.origin, files: 0, modifiedAt: m.createdAt,
});

app.get(
  '/api/units',
  wrap(async (req, res) => {
    const force = req.query.refresh === '1';
    if (force) await discovered(true);
    // ?telemetry=1 re-reads usage counts only (used when a hero just finished), without rescanning every folder.
    const [u, t] = await Promise.all([units(force), telemetry(force || req.query.telemetry === '1')]);
    const db = getDb();
    res.json({
      agents: creditNamedRuns(withUsage([...u.agents, ...db.manualAgents.map(manualToAgent)], t.agents), t.agentRuns ?? []),
      skills: withUsage([...u.skills, ...db.manualSkills.map(manualToSkill)], t.skills),
    });
  }),
);

app.post(
  '/api/units/:kind',
  wrap((req, res) => {
    const kind = req.params.kind === 'agents' ? 'manualAgents' : req.params.kind === 'skills' ? 'manualSkills' : null;
    if (!kind) throw new HttpError(404, 'Unknown unit kind');
    const name = text(req.body?.name, 80);
    if (!name) throw new HttpError(400, 'name is required');
    const unit: ManualUnit = { id: uid('mu_'), name, description: text(req.body?.description, 400), origin: text(req.body?.origin, 40) || 'manual', createdAt: nowIso() };
    mutate((db) => {
      db[kind].push(unit);
      log(kind === 'manualAgents' ? 'agent' : 'skill', `${kind === 'manualAgents' ? 'Hero' : 'Relic'} ${unit.name} enrolled (${unit.origin})`);
    });
    res.status(201).json(unit);
  }),
);

app.delete(
  '/api/units/:kind/:id',
  wrap((req, res) => {
    const kind = req.params.kind === 'agents' ? 'manualAgents' : 'manualSkills';
    mutate((db) => {
      db[kind] = db[kind].filter((u) => u.id !== req.params.id && `manual:${u.id}` !== req.params.id);
    });
    res.status(204).end();
  }),
);

app.get(
  '/api/live',
  wrap(async (_req, res) => {
    const ps = getDb().petitions;
    res.json({ ...(await live()), petitionsStamp: `${ps.length}:${ps[0]?.id ?? ''}:${ps.filter((p) => p.status === 'pending').length}:${ps[0]?.decidedAt ?? ''}` });
  }),
);

app.get('/api/telemetry', wrap(async (req, res) => res.json(await telemetry(req.query.refresh === '1'))));

// ---------- routes: github ----------

app.get(
  '/api/github',
  wrap(async (req, res) => {
    const gh = await github(req.query.refresh === '1');
    const tracked = new Map(getDb().projects.filter((p) => p.repo).map((p) => [p.repo!.toLowerCase(), p.id]));
    res.json({ ...gh, repos: gh.repos.map((r) => ({ ...r, trackedBy: tracked.get(r.fullName.toLowerCase()) })) });
  }),
);

// ---------- routes: petitions to the Archon ----------

/** Find the labor a petition is about: by id, codename, name, or a path inside its folder. */
function laborFor(ref: string): Project | undefined {
  const r = ref.trim().toLowerCase();
  if (!r) return undefined;
  const projects = getDb().projects;
  const direct = projects.find((p) => p.id.toLowerCase() === r || p.codename.toLowerCase() === r || p.name.toLowerCase() === r);
  if (direct) return direct;
  const key = pathKey(ref);
  return projects.find((p) => p.path && (key === pathKey(p.path) || key.startsWith(pathKey(p.path) + '/')));
}

app.post(
  '/api/petitions',
  wrap((req, res) => {
    const b = req.body ?? {};
    const title = text(b.title, 200);
    if (!title) throw new HttpError(400, 'title is required');
    const links = (Array.isArray(b.links) ? b.links : [])
      .map((l: unknown) => (typeof l === 'string' ? { label: l, url: l } : (l as { label?: unknown; url?: unknown })))
      .map((l: { label?: unknown; url?: unknown }) => ({ label: text(l.label, 80) || text(l.url, 200), url: text(l.url, 500) }))
      .filter((l: { url: string }) => /^https?:\/\//.test(l.url))
      .slice(0, 10);
    const petition: Petition = {
      id: uid('pet_'),
      kind: pick(b.kind, ['review', 'approval', 'tidings'], 'review'),
      title,
      body: text(b.body, 2000) || undefined,
      from: text(b.from, 40) || 'Claude',
      projectId: laborFor(text(b.labor, 500))?.id,
      links,
      status: 'pending',
      createdAt: nowIso(),
    };
    mutate((db) => {
      db.petitions.unshift(petition);
      if (db.petitions.length > 200) db.petitions.length = 200;
      log('petition', `${petition.from} petitions the Archon: ${petition.title}`, petition.projectId);
    });
    res.status(201).json(petition);
  }),
);

/** CI status for every pull request linked from a pending petition: { [petitionId]: PrChecks[] }. */
app.get(
  '/api/petitions/checks',
  wrap(async (req, res) => {
    const fresh = req.query.refresh === '1';
    const pending = getDb().petitions.filter((p) => p.status === 'pending');
    const entries = await Promise.all(
      pending.map(async (p) => [p.id, await Promise.all(prLinks(p.links).map((l) => prChecks(l.url, fresh)))] as const),
    );
    res.json(Object.fromEntries(entries.filter(([, list]) => list.length)));
  }),
);

app.patch(
  '/api/petitions/:id',
  wrap(async (req, res) => {
    const p = getDb().petitions.find((x) => x.id === req.params.id);
    if (!p) throw new HttpError(404, 'Petition not found');
    const b = req.body ?? {};
    // An approval in ARGUS never replaces CI: a petition about a pull request can only be granted once every check passes.
    if (b.status === 'granted' && p.status !== 'granted') {
      // every link that is a PR in any form (www., http, casing, /files…), read at its canonical URL
      for (const l of prLinks(p.links)) {
        const c = await prChecks(l.url, true);
        if (c.state !== 'pass') {
          const why =
            c.state === 'fail' ? `checks failing: ${c.checks.filter((x) => x.bucket === 'fail' || x.bucket === 'cancel').map((x) => x.name).join(', ')}`
            : c.state === 'pending' ? 'checks still running'
            : c.state === 'none' ? 'it has no CI checks'
            : `its checks couldn't be read (${c.error ?? 'unknown error'})`;
          throw new HttpError(409, `${l.label}: CI must pass first, ${why}`);
        }
      }
    }
    mutate(() => {
      if ('note' in b) p.note = text(b.note, 1000) || undefined;
      if ('status' in b) {
        const next = pick(b.status, ['pending', 'granted', 'denied'], p.status);
        if (next !== p.status) {
          p.status = next;
          p.decidedAt = next === 'pending' ? undefined : nowIso();
          const verb = next === 'granted' ? (p.kind === 'approval' ? 'granted' : 'answered') : next === 'denied' ? (p.kind === 'approval' ? 'denied' : 'set aside') : 'reopened';
          log('petition', `The Archon ${verb}: ${p.title}`, p.projectId);
        }
      }
    });
    res.json(p);
  }),
);

app.delete(
  '/api/petitions/:id',
  wrap((req, res) => {
    mutate((db) => {
      db.petitions = db.petitions.filter((x) => x.id !== req.params.id);
    });
    res.status(204).end();
  }),
);

app.get('/api/health', (_req, res) => res.json({ ok: true, at: nowIso() }));

// ---------- static (production) ----------

const dist = path.join(ROOT, 'dist');
if (process.env.NODE_ENV === 'production' && fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const status = err instanceof HttpError ? err.status : 500;
  if (status === 500) console.error(err);
  res.status(status).json({ error: (err as Error).message ?? 'Internal error' });
});

app.listen(PORT, HOST, () => {
  const mode = process.env.NODE_ENV === 'production' ? `http://localhost:${PORT}` : 'API only (UI on http://localhost:5177)';
  console.log(`\n  👁  ARGUS is awake — ${mode}`);
  console.log(`  datastore: ${DB_FILE}`);
  console.log(`  claude dir: ${CLAUDE_DIR}${fs.existsSync(CLAUDE_DIR) ? '' : ' (not found)'}\n`);
});
