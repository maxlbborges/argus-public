import { useEffect, useMemo, useState } from 'react';
import type { Priority, Project, ProjectStatus } from '../../shared/types.ts';
import { useStore } from '../store.tsx';
import { api } from '../api.ts';
import { ago, cx, hexId, PRIO_LABEL, progress, stamp, STATUS_GR, STATUS_ORDER } from '../lib.ts';
import { Meter, Prio, Sigil, TaskBox } from './bits.tsx';
import { IconClose, IconGit, IconTrash } from './Icons.tsx';
import { useSignalsFor } from '../views/OperationsView.tsx';

const PRIOS: Priority[] = ['p0', 'p1', 'p2', 'p3'];

function EditableText({
  value, onSave, multiline, placeholder, className,
}: { value: string; onSave: (v: string) => void; multiline?: boolean; placeholder?: string; className?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => {
    if (v.trim() !== value.trim()) onSave(v);
  };
  return multiline ? (
    <textarea className={cx('textarea', className)} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={commit} />
  ) : (
    <input
      className={cx('input', className)}
      value={v}
      placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

export function ProjectDrawer() {
  const { state, openProjectId, openProject, act, agents, skills } = useStore();
  const p = state?.projects.find((x) => x.id === openProjectId);
  const signals = useSignalsFor();
  const [newTask, setNewTask] = useState('');
  const [newPrio, setNewPrio] = useState<Priority>('p2');
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setConfirmDelete(false);
    setNewTask('');
  }, [openProjectId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && openProject(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openProject]);

  const linkedUnits = useMemo(() => {
    if (!p) return [];
    const keys = new Set([p.name.toLowerCase(), (p.path ?? '').replace(/\\/g, '/').split('/').pop()?.toLowerCase() ?? '']);
    return [
      ...agents.filter((a) => a.scope === 'project' && keys.has((a.owner ?? '').toLowerCase())).map((a) => ({ id: a.id, name: a.name, kind: 'agent' as const })),
      ...skills.filter((s) => s.scope === 'project' && keys.has((s.owner ?? '').toLowerCase())).map((s) => ({ id: s.id, name: s.name, kind: 'skill' as const })),
    ];
  }, [p, agents, skills]);

  if (!p) return null;
  const sig = signals(p);
  const pr = progress(p);
  const save = (patch: Partial<Project>) => void act(() => api.updateProject(p.id, patch));
  const tasks = [...p.tasks].sort((a, b) => ['doing', 'todo', 'done'].indexOf(a.status) - ['doing', 'todo', 'done'].indexOf(b.status));

  const addTask = async () => {
    const title = newTask.trim();
    if (!title) return;
    setNewTask('');
    await act(() => api.addTask(p.id, { title, priority: newPrio }));
  };

  return (
    <div className="overlay drawer-overlay" onMouseDown={() => openProject(null)}>
      <aside className={cx('drawer', `st-${p.status}`)} onMouseDown={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <div className="row">
            <Sigil seed={p.id} size={46} />
            <div className="grow">
              <div className="label">
                SCROLL #{hexId(p.id)} · {p.source.toUpperCase()} · BEGUN {stamp(p.createdAt)}
              </div>
              <EditableText className="codename-input" value={p.codename} onSave={(v) => save({ codename: v })} />
            </div>
            <button className="icon-btn" onClick={() => openProject(null)} title="Close (Esc)">
              <IconClose size={16} />
            </button>
          </div>
          <EditableText className="name-input" value={p.name} onSave={(v) => save({ name: v })} />
          <div className="row wrap drawer-status">
            {STATUS_ORDER.map((s: ProjectStatus) => (
              <button key={s} className={cx('seg-btn', `st-${s}`, p.status === s && 'on')} onClick={() => save({ status: s })}>
                {s} <span className="gr">{STATUS_GR[s]}</span>
              </button>
            ))}
          </div>
          <div className="drawer-meter">
            <Meter value={pr.pct} segments={36} tone={p.status === 'done' ? 'cyan' : 'red'} />
            <span className="mono pct">{Math.round(pr.pct * 100)}%</span>
            <select className="select" value={p.priority} onChange={(e) => save({ priority: e.target.value as Priority })} aria-label="Priority">
              {PRIOS.map((x) => (
                <option key={x} value={x}>
                  {x.toUpperCase()} — {PRIO_LABEL[x]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="drawer-body">
          <section>
            <div className="label">The tale</div>
            <EditableText multiline value={p.description} placeholder="What is this labor about?" onSave={(v) => save({ description: v })} />
          </section>
          <section>
            <div className="label">Next action</div>
            <EditableText value={p.nextAction ?? ''} placeholder="The very next thing to do when you sit down with this" onSave={(v) => save({ nextAction: v })} />
          </section>

          <section>
            <div className="row">
              <div className="label grow">
                Trials · {pr.done}/{pr.total}
              </div>
            </div>
            <ul className="tasks">
              {tasks.map((t) => (
                <li key={t.id} className={cx('task', t.status)}>
                  <TaskBox task={t} onCycle={(status) => void act(() => api.updateTask(p.id, t.id, { status }))} />
                  <span className="grow task-title">{t.title}</span>
                  <button
                    className="prio-btn"
                    title="Cycle priority"
                    onClick={() => void act(() => api.updateTask(p.id, t.id, { priority: PRIOS[(PRIOS.indexOf(t.priority) + 1) % 4] }))}
                  >
                    <Prio p={t.priority} />
                  </button>
                  {t.doneAt && <span className="mono faint">{ago(t.doneAt)}</span>}
                  <button className="icon-btn sm" onClick={() => void act(() => api.deleteTask(p.id, t.id))} title="Strike this trial">
                    <IconTrash size={13} />
                  </button>
                </li>
              ))}
              {tasks.length === 0 && <li className="empty">NO TRIALS YET. SET THE FIRST ONE BELOW</li>}
            </ul>
            <div className="row add-task">
              <input
                className="input grow"
                placeholder="+ new trial, press Enter"
                value={newTask}
                onChange={(e) => setNewTask(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void addTask()}
              />
              <select className="select" style={{ width: 80 }} value={newPrio} onChange={(e) => setNewPrio(e.target.value as Priority)}>
                {PRIOS.map((x) => (
                  <option key={x} value={x}>
                    {x.toUpperCase()}
                  </option>
                ))}
              </select>
              <button className="btn primary" onClick={() => void addTask()}>
                Add
              </button>
            </div>
          </section>

          <section className="grid-2">
            <div className="field">
              <div className="label">Local path</div>
              <EditableText value={p.path ?? ''} placeholder="C:\Users\you\code\project" onSave={(v) => save({ path: v })} />
            </div>
            <div className="field">
              <div className="label">GitHub repo</div>
              <EditableText value={p.repo ?? ''} placeholder="owner/repo" onSave={(v) => save({ repo: v })} />
            </div>
            <div className="field" style={{ gridColumn: '1 / -1' }}>
              <div className="label">Tags</div>
              <EditableText value={p.tags.join(', ')} placeholder="comma, separated" onSave={(v) => save({ tags: v.split(',') })} />
            </div>
          </section>

          <section>
            <div className="label">Omens</div>
            <div className="sig-grid mono">
              <div>
                <span className="faint">GIT</span>
                {sig.disc?.git ? (
                  <>
                    <b>
                      <IconGit size={12} /> {sig.disc.git.branch}
                    </b>
                    <span>{sig.disc.git.lastCommitMsg}</span>
                    <span className="dim">
                      {ago(sig.disc.git.lastCommitAt)} ago · {sig.disc.git.dirty ?? 0} uncommitted
                    </span>
                  </>
                ) : (
                  <span className="dim">{p.path ? 'no git repository at path' : 'no local path linked'}</span>
                )}
              </div>
              <div>
                <span className="faint">CLAUDE</span>
                {sig.session ? (
                  <>
                    <b>{sig.session.sessions} sessions</b>
                    <span className="dim">last {ago(sig.session.last)} ago</span>
                  </>
                ) : (
                  <span className="dim">no sessions recorded here</span>
                )}
              </div>
              <div>
                <span className="faint">STACK</span>
                <span>{sig.disc?.stack.join(' · ') || '—'}</span>
              </div>
              <div>
                <span className="faint">COMPANIONS</span>
                {linkedUnits.length ? (
                  linkedUnits.map((u) => (
                    <span key={u.id}>
                      {u.kind === 'agent' ? '⚔' : '⚱'} {u.name}
                    </span>
                  ))
                ) : (
                  <span className="dim">no heroes or relics of its own</span>
                )}
              </div>
            </div>
          </section>
        </div>

        <div className="drawer-foot">
          <span className="label">updated {ago(p.updatedAt)} ago</span>
          <span className="grow" />
          {confirmDelete ? (
            <>
              <span className="label red">Return it to the earth for good?</span>
              <button className="btn sm ghost" onClick={() => setConfirmDelete(false)}>
                Cancel
              </button>
              <button
                className="btn sm primary"
                onClick={async () => {
                  await act(() => api.deleteProject(p.id), `${p.codename} RETURNED TO THE EARTH`);
                  openProject(null);
                }}
              >
                Confirm
              </button>
            </>
          ) : (
            <button className="btn sm ghost danger" onClick={() => setConfirmDelete(true)}>
              <IconTrash size={12} /> Abandon
            </button>
          )}
        </div>
      </aside>
    </div>
  );
}

export function NewProjectModal() {
  const { creating, setCreating, act, openProject } = useStore();
  const [f, setF] = useState({ name: '', codename: '', description: '', status: 'queued' as ProjectStatus, priority: 'p2' as Priority, path: '', repo: '', tags: '', nextAction: '' });
  useEffect(() => {
    if (creating) setF({ name: '', codename: '', description: '', status: 'queued', priority: 'p2', path: '', repo: '', tags: '', nextAction: '' });
  }, [creating]);
  if (!creating) return null;
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async () => {
    if (!f.name.trim()) return;
    const p = await act(() => api.createProject({ ...f, tags: f.tags.split(',') }), 'LABOR BEGUN');
    if (p) {
      setCreating(false);
      openProject(p.id);
    }
  };
  return (
    <div className="overlay" onMouseDown={() => setCreating(false)}>
      <form
        className="modal cut"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="panel-head">
          <h3>A new labor</h3>
          <span className="gr red">νέος ἆθλος</span>
          <span className="spacer" />
          <button type="button" className="icon-btn" onClick={() => setCreating(false)}>
            <IconClose size={14} />
          </button>
        </div>
        <div className="grid-2">
          <label className="field">
            <span className="label">Name *</span>
            <input className="input" autoFocus value={f.name} onChange={set('name')} placeholder="Project name" />
          </label>
          <label className="field">
            <span className="label">Codename</span>
            <input className="input" value={f.codename} onChange={set('codename')} placeholder="auto: first word, e.g. ODYSSEIA" />
          </label>
          <label className="field" style={{ gridColumn: '1 / -1' }}>
            <span className="label">The tale</span>
            <textarea className="textarea" value={f.description} onChange={set('description')} placeholder="What and why" />
          </label>
          <label className="field">
            <span className="label">Status</span>
            <select className="select" value={f.status} onChange={set('status')}>
              {STATUS_ORDER.map((s) => (
                <option key={s} value={s}>
                  {s.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">Priority</span>
            <select className="select" value={f.priority} onChange={set('priority')}>
              {PRIOS.map((x) => (
                <option key={x} value={x}>
                  {x.toUpperCase()} — {PRIO_LABEL[x]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">Local path</span>
            <input className="input" value={f.path} onChange={set('path')} placeholder="~/code/project" />
          </label>
          <label className="field">
            <span className="label">GitHub repo</span>
            <input className="input" value={f.repo} onChange={set('repo')} placeholder="owner/repo" />
          </label>
          <label className="field">
            <span className="label">Tags</span>
            <input className="input" value={f.tags} onChange={set('tags')} placeholder="react, qa" />
          </label>
          <label className="field">
            <span className="label">Next action</span>
            <input className="input" value={f.nextAction} onChange={set('nextAction')} placeholder="First move" />
          </label>
        </div>
        <div className="row" style={{ marginTop: 18, justifyContent: 'flex-end' }}>
          <button type="button" className="btn ghost" onClick={() => setCreating(false)}>
            Turn back
          </button>
          <button type="submit" className="btn primary" disabled={!f.name.trim()}>
            Begin the labor
          </button>
        </div>
      </form>
    </div>
  );
}
