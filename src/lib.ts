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
