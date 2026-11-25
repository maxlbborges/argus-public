import { useMemo } from 'react';
import { useStore } from '../store.tsx';
import { Topology } from '../components/Topology.tsx';
import { Meter, Panel, Prio, TaskBox } from '../components/bits.tsx';
import { ago, cx, normPath, PRIO_WEIGHT, STATUS_ORDER } from '../lib.ts';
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

export function CommandView() {
  const { state, agents, skills, discovered, telemetry, openProject, act } = useStore();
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
    return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);
  }, [discovered, telemetry, projects]);

  const byStatus = STATUS_ORDER.map((s) => ({ s, n: projects.filter((p) => p.status === s).length }));
  const total = Math.max(projects.length, 1);
  const hotUnits = [...agents.map((a) => ({ ...a, k: 'HRO' })), ...skills.map((s) => ({ ...s, k: 'RLC' }))]
    .filter((u) => u.usage)
    .sort((a, b) => (b.usage!.count ?? 0) - (a.usage!.count ?? 0))
    .slice(0, 6);
  const maxUse = Math.max(1, ...hotUnits.map((u) => u.usage!.count));

  return (
    <div className="view command rise">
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
          label="Heroes"
          gr="ἥρωες"
          value={agents.length}
          sub={`${stats.usedAgents.length} with deeds on record`}
          meter={agents.length ? stats.usedAgents.length / agents.length : 0}
          tone="cyan"
        />
        <Stat
          label="Relics"
          gr="κειμήλια"
          value={skills.length}
          sub={`${stats.usedSkills.length} wielded · ${discovered.length} repos seen`}
          meter={skills.length ? stats.usedSkills.length / skills.length : 0}
          tone="amber"
        />
      </div>

      <div className="cmd-main">
        <Panel title="Map of the world" gr="οἰκουμένη" className="topo-panel" right={<span className="label">hover · click to open</span>}>
          <Topology />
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
            {signals.map((s, i) => (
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
          <div className="label" style={{ marginBottom: 8 }}>Most summoned</div>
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
