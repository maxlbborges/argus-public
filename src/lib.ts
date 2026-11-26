import type { AgentUnit, LiveAgent, Priority, Project, ProjectStatus } from '../shared/types.ts';

export const STATUS_ORDER: ProjectStatus[] = ['active', 'queued', 'paused', 'done'];
/** Greek gloss shown next to each status: under way · awaiting · at rest · it is finished. */
export const STATUS_GR: Record<ProjectStatus, string> = { active: 'ἐν ἔργῳ', queued: 'μέλλει', paused: 'ἀνάπαυσις', done: 'τετέλεσται' };
export const PRIO_WEIGHT: Record<Priority, number> = { p0: 0, p1: 1, p2: 2, p3: 3 };
export const PRIO_LABEL: Record<Priority, string> = { p0: 'CRITICAL', p1: 'HIGH', p2: 'NORMAL', p3: 'LOW' };

export function ago(iso?: string): string {
  if (!iso) return '—';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '—';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 0) return 'now';
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h`;
  const d = Math.round(h / 24);
  if (d < 60) return `${d}d`;
  const mo = Math.round(d / 30);
  if (mo < 24) return `${mo}mo`;
  return `${Math.round(mo / 12)}y`;
}

export function stamp(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** FNV-1a → stable small hash for seals and IDs. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export const hexId = (s: string, len = 6) => hash(s).toString(16).toUpperCase().padStart(8, '0').slice(0, len);

export function progress(p: Project): { done: number; total: number; pct: number } {
  const total = p.tasks.length;
  const done = p.tasks.filter((t) => t.status === 'done').length;
  return { done, total, pct: total ? done / total : p.status === 'done' ? 1 : 0 };
}

/** Names a project-scoped hero or relic can carry as `owner` to belong to this labor: its name or its folder name. */
export function ownerKeys(p: Project): Set<string> {
  const tail = (p.path ?? '').replace(/\\/g, '/').split('/').filter(Boolean).pop()?.toLowerCase() ?? '';
  return new Set([p.name.toLowerCase(), tail].filter(Boolean));
}

/** Seven days, the window for "summoned recently". */
export const WEEK_MS = 7 * 24 * 3600 * 1000;

export function normPath(p?: string): string {
  if (!p) return '';
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

export function fuzzy(query: string, target: string): number {
  const q = query.toLowerCase().trim();
  const t = target.toLowerCase();
  if (!q) return 1;
  if (t.includes(q)) return 2 + (t.startsWith(q) ? 1 : 0);
  let i = 0;
  for (const ch of t) if (ch === q[i]) i++;
  return i === q.length ? 1 : 0;
}

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/** Ancient Greek dating: Olympiad number and year within it (Ol. 1, year 1 = 776 BC). */
export function olympiad(d: Date): { ol: number; year: number } {
  const since = d.getFullYear() + 775; // 776 BC is index 0; there is no year zero
  return { ol: Math.floor(since / 4) + 1, year: (since % 4) + 1 };
}

/** e.g. "OL. 701·2" for 2026. */
export const olympiadLabel = (d: Date) => {
  const { ol, year } = olympiad(d);
  return `OL. ${ol}·${year}`;
};

/**
 * Which hero a running subagent is. First by the type it was launched with ("themis" → themis).
 * If it was launched as a generic agent (e.g. "general-purpose") but its task description names a hero
 * as a whole word ("Themis runs the test suite"), credit that hero, preferring project-scoped heroes.
 */
export function heroForLive(l: LiveAgent, agents: AgentUnit[]): AgentUnit | undefined {
  const type = l.agentType.toLowerCase();
  const exact = agents.find((a) => a.name.toLowerCase() === type || `${a.owner ?? ''}:${a.name}`.toLowerCase() === type);
  if (exact) return exact;
  const desc = l.description.toLowerCase();
  const named = agents
    .filter((a) => a.name.length >= 3 && new RegExp(`\\b${a.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(desc))
    .sort((a, b) => (a.scope === 'project' ? 0 : 1) - (b.scope === 'project' ? 0 : 1));
  return named[0];
}

/**
 * The labor a piece of work belongs to. A labor named in the task description (codename, name or folder name, as a
 * whole word) wins, since it says what the work is about; otherwise the labor whose folder contains `cwd`, the
 * folder the launching session was in.
 */
export function laborForWork(cwd: string | undefined, description: string, projects: Project[]): Project | undefined {
  const desc = description.toLowerCase();
  const word = (w: string) => w.length >= 3 && new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(desc);
  const named = projects.find((p) => [p.codename, p.name, ...ownerKeys(p)].some((k) => word(k.toLowerCase())));
  if (named) return named;
  if (!cwd) return undefined;
  const c = normPath(cwd);
  return projects
    .filter((p) => p.path && (c === normPath(p.path) || c.startsWith(normPath(p.path) + '/')))
    .sort((a, b) => normPath(b.path).length - normPath(a.path).length)[0];
}

/** How long an idle hero stays shown under the labor it last worked on. */
export const LAST_EMPLOYED_MS = 24 * 3600 * 1000;

/** Display name for "a Claude Code session is working": the guild's session hero (e.g. Prometheus), or plain wording. */
export function sessionHeroName(state: { config: { guild?: { name: string; session?: boolean }[] } } | null | undefined): string {
  const g = state?.config.guild?.find((x) => x.session);
  return g ? g.name.charAt(0).toUpperCase() + g.name.slice(1) : 'Claude session';
}

/** 1 → I, 2 → II, 14 → XIV. Used to number the Fires of Prometheus. */
export function roman(n: number): string {
  const table: [number, string][] = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let out = '';
  for (const [v, s] of table) for (; n >= v; n -= v) out += s;
  return out;
}

/** Unit id of a Fire: another live main session, shown beside the session hero (see `allAgents` in store.tsx). */
export function fireUnitId(heroName: string, sessionId: string): string {
  return `session:${heroName}:fire:${sessionId}`;
}

/** Whether a unit is a Fire of the session hero (a second, third… live main session). */
export function isFire(unitId: string): boolean {
  return unitId.startsWith('session:') && unitId.includes(':fire:');
}

/** One sticky slot: its number (1 = the hero himself, 2+ a copy) and when its session or run was last seen at work. */
export interface Slot {
  n: number;
  seen: number;
}

/**
 * Sticky slots for one hero's simultaneous work (live sessions for the session hero, working runs for any other).
 * Slot 1 is the hero himself; 2, 3… are his copies (Fires of Prometheus, or numbered echoes "themis · II").
 * `slots` (id → slot) is kept across polls and updated in place:
 *   - an id in `live` (at work on a labor now) refreshes its `seen`;
 *   - an id not in `live` keeps its slot, reserved, for `graceMs` after it was last seen (a session between turns is
 *     not listed as live): its number isn't given to anyone else; after that it is released;
 *   - the hero is never idle while a copy works: whenever any id is live and slot 1 is free or only reserved, the
 *     lowest-numbered live id takes slot 1 (swapping numbers with the reserved holder, if any), or, if no live id holds
 *     a slot yet, the reserved holder moves to the lowest free number from 2 so a new id can take 1;
 *   - nobody else ever moves: a live slot-1 holder keeps it, live copies keep their numbers;
 *   - each id in `live` without a slot takes the lowest free number, in the order given.
 * So a former holder that resumes while someone else holds slot 1 comes back as a copy, or as the hero again if
 * nobody else is live by then. With `graceMs = 0` nothing is ever reserved, so when slot 1 ends the lowest remaining
 * copy steps up. Calling it again with the same input gives the same numbers.
 */
export function stickySlots(slots: Map<string, Slot>, live: string[], now: number, graceMs = 0): void {
  const liveSet = new Set(live);
  for (const id of live) {
    const s = slots.get(id);
    if (s) s.seen = now;
  }
  for (const [id, s] of [...slots]) if (!liveSet.has(id) && now - s.seen > graceMs) slots.delete(id);
  const lowestFree = (from: number) => {
    const taken = new Set([...slots.values()].map((s) => s.n));
    let n = from;
    while (taken.has(n)) n++;
    return n;
  };
  const first = [...slots].find(([, s]) => s.n === 1);
  if (live.length && !(first && liveSet.has(first[0]))) {
    const lowestLive = [...slots].filter(([id]) => liveSet.has(id)).map(([, s]) => s).sort((a, b) => a.n - b.n)[0];
    if (first) first[1].n = lowestLive ? lowestLive.n : lowestFree(2);
    if (lowestLive) lowestLive.n = 1;
  }
  for (const id of live) {
    if (!slots.has(id)) slots.set(id, { n: lowestFree(1), seen: now });
  }
}

/** Unit id of a numbered echo: a hero's second, third… working run at the same time. */
export function echoUnitId(heroId: string, runId: string): string {
  return `echo:${heroId}:${runId}`;
}

export function isEcho(unitId: string): boolean {
  return unitId.startsWith('echo:');
}

/** A GitHub pull request link in any form: petitions that carry one are gated on its CI. Same matcher as the server. */
export { isPrUrl as isPrLink } from '../shared/github.ts';
