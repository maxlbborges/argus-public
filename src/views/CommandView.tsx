import { useEffect, useMemo, useState } from 'react';
import type { AgentUnit, Project } from '../../shared/types.ts';
import { useStore } from '../store.tsx';
import { Topology } from '../components/Topology.tsx';
import { Petitions } from '../components/Petitions.tsx';
import { Meter, Panel, Prio, Sigil, StatusChip, TaskBox } from '../components/bits.tsx';
import { ago, cx, isEcho, isFire, normPath, sessionHeroName, ownerKeys, PRIO_WEIGHT, STATUS_ORDER, WEEK_MS } from '../lib.ts';
import { api } from '../api.ts';
import { IconGit } from '../components/Icons.tsx';

function Stat({ label, gr, value, sub, meter, tone }: { label: string; gr: string; value: number | string; sub: string; meter: number; tone?: 'red' | 'cyan' | 'amber' | 'white' }) {
  return (
    <div className="stat panel cut">
      <div className="row">
        <span className="label">{label}</span>
        <span className="spacer grow" />
        <span className="gr red stat-gr">{gr}</span>
      </div>
      <div className="stat-value">{value}</div>
      <Meter value={meter} segments={20} tone={tone} />
      <div className="mono dim stat-sub">{sub}</div>
    </div>
  );
}

const SHARED_KEY = 'argus.showShared';
const DAY_MS = 24 * 3600 * 1000;

function readShared(): boolean {
  try {
    return localStorage.getItem(SHARED_KEY) === '1';
  } catch {
    return false;
  }
}

/** One labor and its company: the project-scoped heroes that live in its .claude/agents folder. */
/** "4m 12s" since an ISO time. */
function since(iso?: string): string {
  if (!iso) return '';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

/** The function a hero fills, from the guild in the Forge (e.g. themis → Tests). */
function useRoles(): Map<string, string> {
  const { state } = useStore();
  return useMemo(() => new Map((state?.config.guild ?? []).map((g) => [g.name.toLowerCase(), g.role])), [state]);
}

function Company({ p, heroes }: { p: Project; heroes: AgentUnit[] }) {
  const { state, openProject, liveByLabor, sessionNames, copies, employment } = useStore();
  const roles = useRoles();
  const session = liveByLabor.get(p.id);
  const now = Date.now();
  const doing = p.tasks.find((t) => t.status === 'doing');
  const next = p.nextAction ?? doing?.title ?? p.tasks.find((t) => t.status === 'todo')?.title;
  return (
    <article className={cx('company', `st-${p.status}`, session && 'live')} onClick={() => openProject(p.id)}>
      <div className="company-head">
        <span className="pcard-code red">{p.codename}</span>
        <span className="company-name ellipsis">{p.name}</span>
        <span className="grow" />
        <StatusChip status={p.status} />
      </div>
      {session && (
        <div className="live-line mono ellipsis">
          <span className="live-dot" aria-hidden />
          {sessionNames.get(session.id) ?? sessionHeroName(state)} at work · {session.task ?? session.lastAction ?? 'working'}
        </div>
      )}
      {next && (
        <div className="company-next ellipsis">
          <span className="red">❧</span> {next}
        </div>
      )}
      {heroes.length ? (
        <ul className="crew">
          {heroes.map((h) => {
            const e = employment.get(h.id);
            const here = e?.projectId === p.id ? e : undefined;
            const working = here?.state === 'working';
            const hot = !!h.usage?.last && now - new Date(h.usage.last).getTime() < WEEK_MS;
            // a Fire or numbered echo fills its hero's function
            const role = roles.get((copies.get(h.id)?.of ?? h.name).toLowerCase());
            return (
              <li key={h.id} className={cx('crew-hero', hot && 'hot', working && 'live', here?.state === 'returned' && 'returned', isFire(h.id) && 'fire')} title={here?.task ?? h.description}>
                <Sigil seed={h.id} size={26} />
                <span className="crew-main">
                  <span className="crew-name">
                    {working && <span className="live-dot" aria-hidden />}
                    {isFire(h.id) && <span className="fire-glyph" aria-hidden>🔥</span>}
                    {h.name}
                    {role && <span className="crew-role">{role}</span>}
                  </span>
                  {here ? (
                    <span className="crew-doing ellipsis">
                      {here.state === 'working' ? '' : here.state === 'returned' ? `Returned ${ago(here.at)} ago: ` : `Last here ${ago(here.at)} ago: `}
                      {here.task}
                      {working && here.step && <span className="dim"> · {here.step}</span>}
                    </span>
                  ) : h.lastTask ? (
                    <span className="crew-doing ellipsis">Last: {h.lastTask.description} · {ago(h.lastTask.at)} ago</span>
                  ) : null}
                </span>
                <span className="crew-use mono">
                  {working ? <b>IN ACTION · {since(here.startedAt)}</b> : h.usage ? `${h.usage.count}× · ${ago(h.usage.last)}` : 'not yet summoned'}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="crew-empty mono">No hero has worked here in the past day.</div>
      )}
    </article>
  );
}

/** Your guild: every hero who serves all labors, its function, and where it is right now. */
function Guild() {
  const { state, agents, employment, copies, openProject } = useStore();
  const guild = state?.config.guild ?? [];
  if (!guild.length) return null;
  const projects = state?.projects ?? [];
  return (
    <div className="guild">
      {guild.map((g) => {
        const hero = agents.filter((a) => a.name.toLowerCase() === g.name.toLowerCase()).sort((a, b) => (a.scope === 'user' ? 0 : 1) - (b.scope === 'user' ? 0 : 1))[0];
        const e = hero ? employment.get(hero.id) : undefined;
        const labor = e ? projects.find((p) => p.id === e.projectId) : undefined;
        // its Fires (session hero) or numbered echoes working elsewhere at the same time
        const more = [...copies.values()].filter((c) => c.of.toLowerCase() === g.name.toLowerCase()).length;
        const moreLabel = more ? ` · +${more} ${g.session ? (more === 1 ? 'fire' : 'fires') : more === 1 ? 'echo' : 'echoes'}` : '';
        return (
          <button
            key={g.name}
            className={cx('guild-hero', e?.state === 'working' && 'live', !hero && 'missing')}
            onClick={() => labor && openProject(labor.id)}
            title={hero?.description ?? `No agent named ${g.name} in ~/.claude/agents`}
          >
            <Sigil seed={hero?.id ?? g.name} size={34} />
            <span className="guild-main">
              <span className="guild-name">
                {e?.state === 'working' && <span className="live-dot" aria-hidden />}
                {g.name}
              </span>
              <span className="guild-role">
                {g.role}
                {moreLabel && <span className={cx('guild-more', g.session && 'fire')}>{moreLabel}</span>}
              </span>
              <span className="guild-where ellipsis">
                {!hero
                  ? 'not found in ~/.claude/agents'
                  : e && labor
                    ? e.state === 'working'
                      ? <>Working on <b>{labor.codename}</b>{e.step ? ` · ${e.step}` : ''}</>
                      : e.state === 'returned'
                        ? <>Returned from <b>{labor.codename}</b> · {ago(e.at)} ago</>
                        : <>Idle · last on <b>{labor.codename}</b> {ago(e.at)} ago</>
                    : 'Idle'}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function CommandView() {
  const { state, agents, skills, discovered, telemetry, openProject, act, live, liveSessions, liveByLabor, employment, heroOfRun } = useStore();
  // re-render every second while someone is working, so the timers tick
  const [, tick] = useState(0);
  const anyWorking = live.some((l) => l.status === 'working');
  useEffect(() => {
    if (!anyWorking) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [anyWorking]);
  const projects = state?.projects ?? [];

  const stats = useMemo(() => {
    const active = projects.filter((p) => p.status === 'active');
    const tasks = projects.flatMap((p) => p.tasks);
    const open = tasks.filter((t) => t.status !== 'done');
    const doing = tasks.filter((t) => t.status === 'doing');
    const usedAgents = agents.filter((a) => a.usage);
    const usedSkills = skills.filter((s) => s.usage);
    return { active, tasks, open, doing, usedAgents, usedSkills };
  }, [projects, agents, skills]);

  const directives = useMemo(() => {
    const rank = { active: 0, queued: 1, paused: 2, done: 3 } as const;
    return projects
      .filter((p) => p.status !== 'done')
      .flatMap((p) => p.tasks.filter((t) => t.status !== 'done').map((t) => ({ t, p })))
      .sort(
        (a, b) =>
          (a.t.status === 'doing' ? 0 : 1) - (b.t.status === 'doing' ? 0 : 1) ||
          rank[a.p.status] - rank[b.p.status] ||
          PRIO_WEIGHT[a.t.priority] - PRIO_WEIGHT[b.t.priority] ||
          PRIO_WEIGHT[a.p.priority] - PRIO_WEIGHT[b.p.priority],
      )
      .slice(0, 9);
  }, [projects]);

  const signals = useMemo(() => {
    type Sig = { at: string; title: string; detail: string; kind: 'git' | 'claude'; pid?: string };
    const byPath = new Map(projects.filter((p) => p.path).map((p) => [normPath(p.path), p]));
    const out: Sig[] = [];
    for (const d of discovered) {
      if (!d.git?.lastCommitAt) continue;
      out.push({ at: d.git.lastCommitAt, title: d.name, detail: d.git.lastCommitMsg ?? 'commit', kind: 'git', pid: byPath.get(normPath(d.path))?.id });
    }
    for (const s of telemetry?.sessions ?? []) {
      const tail = s.cwd.replace(/\\/g, '/').split('/').filter(Boolean).pop() ?? s.cwd;
      out.push({ at: s.last, title: tail, detail: `${s.sessions} Claude session${s.sessions > 1 ? 's' : ''}`, kind: 'claude', pid: byPath.get(normPath(s.cwd))?.id });
    }
    return out.sort((a, b) => b.at.localeCompare(a.at));
  }, [discovered, telemetry, projects]);

  const [showShared, setShowShared] = useState(readShared);
  const toggleShared = () => {
    setShowShared((v) => {
      try {
        localStorage.setItem(SHARED_KEY, v ? '0' : '1');
      } catch {
        /* storage blocked */
      }
      return !v;
    });
  };

  /** Labors that aren't done, each with its own heroes. Labors with a company or under way come first. */
  const companies = useMemo(() => {
    const rank = { active: 0, queued: 1, paused: 2, done: 3 } as const;
    return projects
      .filter((p) => p.status !== 'done')
      .map((p) => {
        const keys = ownerKeys(p);
        // the labor's own project-scoped heroes, plus any hero employed on it right now or in the past day
        // (an echo of a project hero belongs only where its run works, not to its hero's home labor)
        const own = agents.filter((a) => a.scope === 'project' && !isEcho(a.id) && keys.has((a.owner ?? '').toLowerCase()));
        // only heroes working here now or just back (≤30 min); an older last task doesn't keep them in the company
        const employed = agents.filter((a) => { const e = employment.get(a.id); return e?.projectId === p.id && e.state !== 'last' && !own.includes(a); });
        const busyFirst = (a: AgentUnit) => ({ working: 0, returned: 1, last: 2 })[employment.get(a.id)?.state ?? 'last'];
        return { p, heroes: [...employed.sort((x, y) => busyFirst(x) - busyFirst(y)), ...own] };
      })
      .sort((a, b) => (b.heroes.length ? 1 : 0) - (a.heroes.length ? 1 : 0) || rank[a.p.status] - rank[b.p.status] || PRIO_WEIGHT[a.p.priority] - PRIO_WEIGHT[b.p.priority]);
  }, [projects, agents, employment]);
  const enlisted = companies.reduce((n, c) => n + c.heroes.length, 0);
  const enlistedHot = companies.reduce((n, c) => n + c.heroes.filter((h) => h.usage?.last && Date.now() - new Date(h.usage.last).getTime() < WEEK_MS).length, 0);
  const workingCount = live.filter((l) => l.status === 'working').length;
  // runs that belong to no hero at all (an older run of a hero who is working again is not a stray)
  const strays = live.filter((l) => !heroOfRun.has(l.id));
  const labored = new Set([...liveByLabor.values()].map((l) => l.id));
  const straySessions = liveSessions.filter((l) => !labored.has(l.id));
  const omensToday = signals.filter((s) => Date.now() - new Date(s.at).getTime() < DAY_MS).length;

  const byStatus = STATUS_ORDER.map((s) => ({ s, n: projects.filter((p) => p.status === s).length }));
  const total = Math.max(projects.length, 1);
  const hotUnits = [...agents.map((a) => ({ ...a, k: 'HRO' })), ...(showShared ? skills.map((s) => ({ ...s, k: 'RLC' })) : [])]
    .filter((u) => u.usage)
    .sort((a, b) => (b.usage!.count ?? 0) - (a.usage!.count ?? 0))
    .slice(0, 6);
  const maxUse = Math.max(1, ...hotUnits.map((u) => u.usage!.count));

  return (
    <div className="view command rise">
      <Petitions />
      <div className="stats">
        <Stat label="Labors under way" gr="ἐν ἔργῳ" value={stats.active.length} sub={`${projects.length} in the archive`} meter={stats.active.length / total} />
        <Stat
          label="Open trials"
          gr="πεῖραι"
          value={stats.open.length}
          sub={`${stats.doing.length} taken up · ${stats.tasks.length - stats.open.length} won`}
          meter={stats.tasks.length ? 1 - stats.open.length / stats.tasks.length : 0}
          tone="white"
        />
        <Stat
          label="Heroes in companies"
          gr="ἑταιρεῖαι"
          value={enlisted}
          sub={`${enlistedHot} summoned this week · ${agents.length} on the whole roll`}
          meter={enlisted ? enlistedHot / enlisted : 0}
          tone="cyan"
        />
        <Stat
          label="Omens today"
          gr="οἰωνοί"
          value={omensToday}
          sub={`commits + Claude sessions · ${discovered.length} repos watched`}
          meter={Math.min(1, omensToday / 10)}
          tone="amber"
        />
      </div>

      <div className="cmd-main">
        <Panel
          title="Map of the world"
          gr="οἰκουμένη"
          className="topo-panel"
          right={
            <button className={cx('btn sm', showShared && 'primary')} onClick={toggleShared} aria-pressed={showShared} title="Also show heroes and relics that don't belong to a labor">
              {showShared ? 'Hide shared' : 'Show shared'}
            </button>
          }
        >
          <Topology showShared={showShared} />
        </Panel>
        <Panel title="Trials at hand" gr="πεῖραι" className="directives" right={<span className="label">{directives.length} shown</span>}>
          {directives.length === 0 && <div className="empty">EVERY TRIAL IS WON. REST, ARCHON.</div>}
          <ul className="dir-list">
            {directives.map(({ t, p }) => (
              <li key={t.id} className={cx('dir', t.status)} onClick={() => openProject(p.id)}>
                <TaskBox task={t} onCycle={(status) => void act(() => api.updateTask(p.id, t.id, { status }))} />
                <div className="grow">
                  <div className="dir-title">{t.title}</div>
                  <div className="mono dir-meta">
                    <span className="red">{p.codename}</span> · {t.status === 'doing' ? 'TAKEN UP' : 'AHEAD'}
                  </div>
                </div>
                <Prio p={t.priority} />
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <Panel
        title="Companies"
        gr="ἑταιρεῖαι"
        right={
          workingCount ? (
            <span className="label live-label">
              <span className="live-dot" aria-hidden /> {workingCount} {workingCount === 1 ? 'hero' : 'heroes'} in action
            </span>
          ) : (
            <span className="label">your guild, and each labor with the heroes employed on it</span>
          )
        }
      >
        <Guild />
        {companies.length === 0 ? (
          <div className="empty">NO LABORS UNDER WAY</div>
        ) : (
          <div className="companies">
            {companies.map(({ p, heroes }) => (
              <Company key={p.id} p={p} heroes={heroes} />
            ))}
          </div>
        )}
        {(strays.length > 0 || straySessions.length > 0) && (
          <div className="strays">
            <span className="label">Also at work, outside any company</span>
            <ul>
              {strays.map((l) => (
                <li key={l.id} className={cx('stray', l.status)}>
                  {l.status === 'working' ? <span className="live-dot" aria-hidden /> : <span className="faint">✓</span>}
                  <span className="mono stray-type">{l.agentType}</span>
                  <span className="grow ellipsis">{l.description}</span>
                  <span className="mono dim">{l.status === 'working' ? since(l.startedAt) : `${ago(l.lastAt)} ago`}</span>
                </li>
              ))}
              {straySessions.map((l) => (
                <li key={l.id} className="stray working">
                  <span className="live-dot" aria-hidden />
                  <span className="mono stray-type">session</span>
                  <span className="grow ellipsis">
                    {l.cwd.replace(/\\/g, '/').split('/').filter(Boolean).slice(-2).join('/')} <span className="dim">· {l.lastAction ?? 'working'}</span>
                  </span>
                  <span className="mono dim">{ago(l.lastAt)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Panel>

      <div className="cmd-lower">
        <Panel title="Tidings" gr="ἀγγελίαι">
          <ul className="feed">
            {(state?.activity ?? []).slice(0, 9).map((a) => (
              <li key={a.id} className={cx('feed-item', a.kind)}>
                <span className="mono feed-at">{ago(a.at)}</span>
                <span className="feed-kind mono">{a.kind}</span>
                <span className="grow feed-msg">{a.message}</span>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Omens" gr="οἰωνοί">
          {signals.length === 0 && <div className="empty">NO OMENS YET. SET SCAN ROOTS IN THE FORGE</div>}
          <ul className="feed">
            {signals.slice(0, 8).map((s, i) => (
              <li key={i} className="feed-item sig" onClick={() => s.pid && openProject(s.pid)} style={{ cursor: s.pid ? 'pointer' : 'default' }}>
                <span className="mono feed-at">{ago(s.at)}</span>
                <span className={cx('sig-kind', s.kind)}>{s.kind === 'git' ? <IconGit size={13} /> : '◈'}</span>
                <span className="grow">
                  <span className="sig-title">{s.title}</span> <span className="dim">— {s.detail}</span>
                </span>
                {s.pid && <span className="chip solid">CLAIMED</span>}
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="The census" gr="ἀπογραφή">
          <div className="dist-bar">
            {byStatus.map(({ s, n }) => (n ? <span key={s} className={`st-${s}`} style={{ flex: n }} title={`${s}: ${n}`} /> : null))}
          </div>
          <div className="dist-legend mono">
            {byStatus.map(({ s, n }) => (
              <span key={s} className={`st-${s}`}>
                <i /> {s} <b>{n}</b>
              </span>
            ))}
          </div>
          <div className="hr" />
          <div className="label" style={{ marginBottom: 8 }}>{showShared ? 'Most summoned' : 'Most summoned heroes'}</div>
          {hotUnits.length === 0 && <div className="empty">THE ORACLE HAS HEARD NOTHING YET</div>}
          {hotUnits.map((u) => (
            <div key={u.id} className="use-row">
              <span className="mono faint">{u.k}</span>
              <span className="grow ellipsis">{u.name}</span>
              <span className="use-bar">
                <span style={{ width: `${(u.usage!.count / maxUse) * 100}%` }} />
              </span>
              <span className="mono">{u.usage!.count}</span>
            </div>
          ))}
        </Panel>
      </div>
    </div>
  );
}
