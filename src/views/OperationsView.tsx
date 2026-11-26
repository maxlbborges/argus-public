import { useMemo, useState } from 'react';
import type { DiscoveredProject, Project, ProjectStatus } from '../../shared/types.ts';
import { useStore } from '../store.tsx';
import { Meter, Panel, Prio, StatusChip } from '../components/bits.tsx';
import { ago, cx, fuzzy, normPath, PRIO_WEIGHT, progress, sessionHeroName, STATUS_ORDER } from '../lib.ts';
import { api } from '../api.ts';
import { IconEye, IconFolder, IconGit, IconLink, IconPlus, IconRefresh, IconSearch } from '../components/Icons.tsx';

export function useSignalsFor() {
  const { discovered, telemetry } = useStore();
  return useMemo(() => {
    const git = new Map(discovered.map((d) => [normPath(d.path), d]));
    const sessions = new Map((telemetry?.sessions ?? []).map((s) => [normPath(s.cwd), s]));
    return (p: Project) => ({
      disc: p.path ? git.get(normPath(p.path)) : undefined,
      session: p.path ? sessions.get(normPath(p.path)) : undefined,
    });
  }, [discovered, telemetry]);
}

function ProjectCard({ p }: { p: Project }) {
  const { state, openProject, liveByLabor, sessionNames } = useStore();
  const live = liveByLabor.get(p.id);
  const sig = useSignalsFor()(p);
  const pr = progress(p);
  const next = p.nextAction ?? p.tasks.find((t) => t.status === 'doing')?.title ?? p.tasks.find((t) => t.status === 'todo')?.title;
  return (
    <article className={cx('pcard cut', `st-${p.status}`, live && 'live')} onClick={() => openProject(p.id)}>
      <div className="pcard-top">
        <span className="mono red pcard-code">{p.codename}</span>
        <span className="grow" />
        <Prio p={p.priority} />
        <StatusChip status={p.status} />
      </div>
      <h4 className="pcard-name">{p.name}</h4>
      {live && (
        <div className="live-line mono ellipsis">
          <span className="live-dot" aria-hidden />
          {sessionNames.get(live.id) ?? sessionHeroName(state)} at work · {live.task ?? live.lastAction ?? 'working'}
        </div>
      )}
      <p className="pcard-desc clamp-2">{p.description || <span className="faint">No tale told yet.</span>}</p>
      <div className="pcard-progress">
        <Meter value={pr.pct} segments={28} tone={p.status === 'done' ? 'cyan' : p.status === 'paused' ? 'amber' : 'red'} />
        <span className="mono">
          {pr.done}/{pr.total}
        </span>
      </div>
      {next && (
        <div className="pcard-next">
          <span className="red">❧ NEXT</span> <span className="ellipsis">{next}</span>
        </div>
      )}
      <div className="pcard-foot mono">
        {sig.disc?.git ? (
          <span title={sig.disc.git.lastCommitMsg}>
            <IconGit size={12} /> {sig.disc.git.branch} · {ago(sig.disc.git.lastCommitAt)}
            {sig.disc.git.dirty ? <b className="amber"> ±{sig.disc.git.dirty}</b> : null}
          </span>
        ) : p.path ? (
          <span>
            <IconFolder size={12} /> on this hearth
          </span>
        ) : (
          <span className="faint">no local path</span>
        )}
        {sig.session && <span title="Claude Code sessions in this folder">◈ {sig.session.sessions} sess · {ago(sig.session.last)}</span>}
        <span className="pcard-tags">
          {p.tags.slice(0, 4).map((t) => (
            <span key={t} className="tag">
              {t}
            </span>
          ))}
        </span>
      </div>
    </article>
  );
}

function DiscoveredRow({ d }: { d: DiscoveredProject }) {
  const { act, openProject, refreshDiscovered } = useStore();
  const track = async () => {
    const created = await act(
      () =>
        api.createProject({
          name: d.name,
          path: d.path,
          status: 'queued',
          priority: 'p2',
          tags: d.stack.slice(0, 5),
          repo: d.git?.remote?.match(/github\.com[:/](.+?)(\.git)?$/)?.[1],
          source: 'scan',
          description: d.git?.lastCommitMsg ? `Last commit: ${d.git.lastCommitMsg}` : '',
        }),
      `CLAIMED ${d.name.toUpperCase()}`,
    );
    await refreshDiscovered();
    if (created) openProject(created.id);
  };
  return (
    <tr>
      <td>
        <div className="disc-name">{d.name}</div>
        <div className="mono faint disc-path ellipsis" title={d.path}>
          {d.path}
        </div>
      </td>
      <td>
        <div className="row wrap" style={{ gap: 4 }}>
          {d.stack.slice(0, 4).map((s) => (
            <span key={s} className="tag">
              {s}
            </span>
          ))}
        </div>
      </td>
      <td className="mono">
        {d.git ? (
          <>
            {d.git.branch}
            {d.git.dirty ? <span className="amber"> ±{d.git.dirty}</span> : null}
          </>
        ) : (
          <span className="faint">—</span>
        )}
      </td>
      <td className="mono dim">{ago(d.modifiedAt)}</td>
      <td className="actions">
        <button className="btn sm primary" onClick={() => void track()}>
          <IconPlus size={12} /> Claim
        </button>
        <button className="btn sm ghost" onClick={() => void act(() => api.ignore(d.path)).then(() => refreshDiscovered())}>
          Ignore
        </button>
      </td>
    </tr>
  );
}

function GithubPanel() {
  const { github, act, openProject, refreshGithub, setView, loading } = useStore();
  const [showAll, setShowAll] = useState(false);
  if (!github) return null;
  const right = (
    <button className={cx('icon-btn', loading.github && 'spinning')} onClick={() => void refreshGithub(true)} title="Send the messenger again">
      <IconRefresh size={14} />
    </button>
  );
  if (!github.configured)
    return (
      <Panel title="Hermes · GitHub" gr="Ἑρμῆς" right={right}>
        <div className="empty">
          THE MESSENGER HAS NO ROAD. Set a GitHub user in{' '}
          <a href="#system" onClick={() => setView('system')} className="red">
            THE FORGE
          </a>{' '}
          or add GITHUB_TOKEN to .env
        </div>
      </Panel>
    );
  const repos = github.repos.filter((r) => !r.archived);
  const list = showAll ? repos : repos.slice(0, 8);
  return (
    <Panel
      title="Hermes · GitHub"
      gr="Ἑρμῆς"
      right={
        <>
          <span className="label">
            {github.user} · {github.authenticated ? 'AUTH' : 'PUBLIC'} · {repos.length} repos
          </span>
          {right}
        </>
      }
    >
      {github.error && <div className="empty red">{github.error}</div>}
      <div className="gh-grid">
        {list.map((r) => (
          <div key={r.fullName} className="gh-repo">
            <div className="row">
              <span className="gh-name grow ellipsis">{r.name}</span>
              {r.private && <span className="chip">PRIV</span>}
              <a href={r.url} target="_blank" rel="noreferrer" className="icon-btn sm" onClick={(e) => e.stopPropagation()} title="Open on GitHub">
                <IconLink size={13} />
              </a>
            </div>
            <div className="dim gh-desc clamp-2">{r.description ?? '—'}</div>
            <div className="row mono gh-meta">
              <span>{r.language ?? '—'}</span>
              <span>★ {r.stars}</span>
              <span>⚑ {r.openIssues}</span>
              <span className="grow">{ago(r.pushedAt)}</span>
              {r.trackedBy ? (
                <button className="btn sm" onClick={() => openProject(r.trackedBy!)}>
                  <IconEye size={12} /> Open
                </button>
              ) : (
                <button
                  className="btn sm primary"
                  onClick={async () => {
                    const p = await act(
                      () => api.createProject({ name: r.name, repo: r.fullName, description: r.description ?? '', tags: r.language ? [r.language] : [], source: 'github', status: 'queued' }),
                      `CLAIMED ${r.name.toUpperCase()}`,
                    );
                    await refreshGithub();
                    if (p) openProject(p.id);
                  }}
                >
                  <IconPlus size={12} /> Claim
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      {repos.length > 8 && (
        <button className="btn ghost sm" style={{ marginTop: 12 }} onClick={() => setShowAll((s) => !s)}>
          {showAll ? 'Show fewer' : `Show all ${repos.length}`}
        </button>
      )}
    </Panel>
  );
}

export function OperationsView() {
  const { state, discovered, setCreating, refreshDiscovered, loading, act } = useStore();
  const [filter, setFilter] = useState<ProjectStatus | 'all'>('all');
  const [q, setQ] = useState('');
  const projects = state?.projects ?? [];

  const visible = useMemo(
    () =>
      projects
        .filter((p) => filter === 'all' || p.status === filter)
        .filter((p) => !q || fuzzy(q, `${p.name} ${p.codename} ${p.tags.join(' ')} ${p.description}`) > 0)
        .sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || PRIO_WEIGHT[a.priority] - PRIO_WEIGHT[b.priority]),
    [projects, filter, q],
  );
  const untracked = discovered.filter((d) => !d.trackedBy);

  return (
    <div className="view ops rise">
      <div className="toolbar">
        <div className="seg">
          {(['all', ...STATUS_ORDER] as const).map((s) => (
            <button key={s} className={cx('seg-btn', filter === s && 'on', s !== 'all' && `st-${s}`)} onClick={() => setFilter(s)}>
              {s}
              <span className="mono">{s === 'all' ? projects.length : projects.filter((p) => p.status === s).length}</span>
            </button>
          ))}
        </div>
        <div className="search">
          <IconSearch size={14} />
          <input className="input" placeholder="filter labors…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <span className="grow" />
        <button className="btn primary" onClick={() => setCreating(true)}>
          <IconPlus size={14} /> New labor
        </button>
      </div>

      <div className="pgrid">
        {visible.map((p) => (
          <ProjectCard key={p.id} p={p} />
        ))}
        {visible.length === 0 && <div className="empty" style={{ gridColumn: '1 / -1' }}>NO LABORS MATCH THIS FILTER</div>}
      </div>

      <Panel
        title="Unclaimed lands"
        gr="ἀδέσποτα"
        right={
          <>
            <span className="label">{untracked.length} unclaimed repos in the scan roots</span>
            {(state?.ignoredPaths.length ?? 0) > 0 && (
              <button className="btn sm ghost" onClick={() => void act(() => api.unignoreAll()).then(() => refreshDiscovered())}>
                Restore {state!.ignoredPaths.length} ignored
              </button>
            )}
            <button className={cx('icon-btn', loading.discovered && 'spinning')} onClick={() => void refreshDiscovered(true)} title="Rescan folders">
              <IconRefresh size={14} />
            </button>
          </>
        }
      >
        {untracked.length === 0 ? (
          <div className="empty">{discovered.length ? 'EVERY REPO ARGUS SEES IS CLAIMED' : 'NOTHING SEEN YET. ADD SCAN ROOTS IN THE FORGE'}</div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Repository</th>
                  <th>Stack</th>
                  <th>Branch</th>
                  <th>Last omen</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {untracked.map((d) => (
                  <DiscoveredRow key={d.path} d={d} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <GithubPanel />
    </div>
  );
}
