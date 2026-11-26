import { useMemo, useState } from 'react';
import type { AgentUnit, SkillUnit, UnitScope } from '../../shared/types.ts';
import { useStore } from '../store.tsx';
import { Panel, Sigil } from '../components/bits.tsx';
import { ago, cx, fuzzy, hexId, isEcho, isFire } from '../lib.ts';
import { api } from '../api.ts';
import { IconPlus, IconRefresh, IconSearch, IconTrash } from '../components/Icons.tsx';

type Kind = 'agents' | 'skills';
type AnyUnit = (AgentUnit | SkillUnit) & { tools?: string[]; model?: string; files?: number };
const SCOPES: (UnitScope | 'all')[] = ['all', 'user', 'project', 'plugin', 'extra', 'manual'];
const SCOPE_GR: Record<string, string> = { all: 'πάντες', user: 'ἴδιοι', project: 'ἔργου', plugin: 'ξένοι', extra: 'βάρβαροι', manual: 'χειρί' };
const WEEK = 7 * 24 * 3600 * 1000;

function readiness(u: AnyUnit): { label: string; cls: string } {
  // only live work reads as active (IN ACTION / RETURNED, set by the card); recent use is just history
  if (u.usage?.last && Date.now() - new Date(u.usage.last).getTime() < WEEK) return { label: 'AT REST · USED THIS WEEK', cls: 'recent' };
  if (u.usage) return { label: 'AT REST · PROVEN', cls: 'tested' };
  return { label: 'AT REST', cls: 'standby' };
}

function UnitCard({ u, kind }: { u: AnyUnit; kind: Kind }) {
  const { act, refreshUnits, toast, liveByHero, liveByRelic, employment } = useStore();
  const l = kind === 'agents' ? liveByHero.get(u.id) : undefined;
  const rl = kind === 'skills' ? liveByRelic.get(u.id) : undefined;
  // the session hero and his Fires are at work while their main Claude session is live
  const se = kind === 'agents' && u.id.startsWith('session:') ? employment.get(u.id) : undefined;
  const sessionWorking = se?.state === 'working';
  const fire = isFire(u.id);
  const r = l?.status === 'working' || sessionWorking ? { label: 'IN ACTION', cls: 'deployed live' } : l?.status === 'returned' ? { label: 'RETURNED', cls: 'deployed' } : rl ? { label: 'IN USE', cls: 'deployed live' } : readiness(u);
  return (
    <article className={cx('ucard cut', kind, r.cls, fire && 'fire')}>
      <div className="row ucard-top">
        <Sigil seed={u.id} size={44} kind={kind === 'agents' ? 'agent' : 'skill'} />
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="label">
            {kind === 'agents' ? 'HRO' : 'RLC'}-{hexId(u.id)} · <span className={cx('ready', r.cls)}>{r.label}</span>
          </div>
          <h4 className="ucard-name ellipsis" title={u.name}>
            {fire && <span className="fire-glyph" aria-hidden>🔥</span>}
            {u.name}
          </h4>
          <div className="row wrap" style={{ gap: 6 }}>
            <span className={cx('chip', `sc-${u.scope}`)}>
              {u.scope}
              {u.owner ? `:${u.owner}` : ''}
            </span>
            {u.model && <span className="chip">{u.model}</span>}
          </div>
        </div>
      </div>
      {sessionWorking && !l ? (
        <div className="ucard-live ellipsis">
          <b>Now:</b> {se!.task} <span className="mono">· {se!.step ?? 'working'}</span>
        </div>
      ) : l?.status === 'working' ? (
        <div className="ucard-live ellipsis">
          <b>Now:</b> {l.description} <span className="mono">· {l.lastAction ?? 'working'}</span>
        </div>
      ) : (l || (u as AgentUnit).lastTask) ? (
        <div className="ucard-last ellipsis">
          <b>Last:</b> {l?.description ?? (u as AgentUnit).lastTask!.description} <span className="mono">· {ago(l?.lastAt ?? (u as AgentUnit).lastTask!.at)} ago</span>
        </div>
      ) : null}
      {rl && <div className="ucard-live mono ellipsis">⚡ used {ago(rl.at)} ago{rl.where ? ` · ${rl.where.replace(/\\/g, '/').split('/').filter(Boolean).pop()}` : ''}</div>}
      <p className="ucard-desc">{u.description || <span className="faint">No tale told of this one.</span>}</p>
      {u.tools && u.tools.length > 0 && (
        <div className="row wrap ucard-tools">
          {u.tools.slice(0, 8).map((t) => (
            <span key={t} className="tag">
              {t}
            </span>
          ))}
          {u.tools.length > 8 && <span className="tag">+{u.tools.length - 8}</span>}
        </div>
      )}
      <div className="ucard-foot mono">
        <span className="ucount">
          <b>{u.usage?.count ?? 0}</b> runs
        </span>
        <span className="dim">{u.usage?.last ? `last ${ago(u.usage.last)} ago` : 'never summoned'}</span>
        <span className="grow" />
        {typeof u.files === 'number' && u.files > 0 && <span className="faint">{u.files} files</span>}
        {u.file && (
          <button
            className="icon-btn sm"
            title={`Copy path: ${u.file}`}
            onClick={() => {
              void navigator.clipboard?.writeText(u.file!);
              toast({ title: 'PATH COPIED', body: u.file });
            }}
          >
            ⧉
          </button>
        )}
        {u.scope === 'manual' && (
          <button
            className="icon-btn sm"
            title="Remove manual entry"
            onClick={() => void act(() => api.deleteUnit(kind, u.id)).then(() => refreshUnits())}
          >
            <IconTrash size={12} />
          </button>
        )}
      </div>
    </article>
  );
}

function AddUnit({ kind, onDone }: { kind: Kind; onDone: () => void }) {
  const { act, refreshUnits } = useStore();
  const [f, setF] = useState({ name: '', description: '', origin: 'Cowork' });
  const submit = async () => {
    if (!f.name.trim()) return;
    await act(() => api.addUnit(kind, f), `${kind === 'agents' ? 'HERO' : 'RELIC'} ENROLLED`);
    await refreshUnits();
    onDone();
  };
  return (
    <form
      className="add-unit cut"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <input className="input" autoFocus placeholder="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <input className="input grow" placeholder="what it does" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
      <input className="input" style={{ width: 140 }} placeholder="origin (Cowork, Cursor…)" value={f.origin} onChange={(e) => setF({ ...f, origin: e.target.value })} />
      <button className="btn primary" type="submit">
        Enroll
      </button>
      <button className="btn ghost" type="button" onClick={onDone}>
        Cancel
      </button>
    </form>
  );
}

export function UnitsView({ kind }: { kind: Kind }) {
  const store = useStore();
  // numbered echoes are a hero's extra runs, not heroes of their own: the hero's card already shows it at work
  const list = (kind === 'agents' ? store.agents.filter((a) => !isEcho(a.id)) : store.skills) as AnyUnit[];
  const [scope, setScope] = useState<UnitScope | 'all'>('all');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'usage' | 'name' | 'recent'>('usage');
  const [adding, setAdding] = useState(false);

  const visible = useMemo(() => {
    const out = list
      .filter((u) => scope === 'all' || u.scope === scope)
      .filter((u) => !q || fuzzy(q, `${u.name} ${u.description} ${u.owner ?? ''} ${(u.tools ?? []).join(' ')}`) > 0);
    out.sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'recent') return (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? '');
      return (b.usage?.count ?? 0) - (a.usage?.count ?? 0) || a.name.localeCompare(b.name);
    });
    return out;
  }, [list, scope, q, sort]);

  const deployed = list.filter((u) => readiness(u).cls === 'recent').length;
  const runs = list.reduce((n, u) => n + (u.usage?.count ?? 0), 0);
  const tele = store.telemetry;

  return (
    <div className="view units rise">
      <div className="unit-summary">
        <div className="us-cell cut">
          <span className="label">On the roll</span>
          <b>{list.length}</b>
        </div>
        <div className="us-cell cut">
          <span className="label">Used this week</span>
          <b className="red">{deployed}</b>
        </div>
        <div className="us-cell cut">
          <span className="label">Deeds on record</span>
          <b>{runs}</b>
        </div>
        <div className="us-cell cut wide">
          <span className="label">The oracle's ear</span>
          <span className="mono dim">
            {tele?.enabled
              ? `${tele.scannedFiles} Claude Code transcripts heard · ${ago(tele.generatedAt)} ago`
              : 'stopped in the Forge'}
          </span>
        </div>
      </div>

      <div className="toolbar">
        <div className="seg">
          {SCOPES.map((s) => {
            const n = s === 'all' ? list.length : list.filter((u) => u.scope === s).length;
            if (s !== 'all' && n === 0) return null;
            return (
              <button key={s} className={cx('seg-btn', scope === s && 'on')} onClick={() => setScope(s)}>
                {s} <span className="gr">{SCOPE_GR[s]}</span>
                <span className="mono">{n}</span>
              </button>
            );
          })}
        </div>
        <div className="search">
          <IconSearch size={14} />
          <input className="input" placeholder={`filter ${kind === 'agents' ? 'heroes' : 'relics'}…`} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="select" style={{ width: 150 }} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
          <option value="usage">SORT: USAGE</option>
          <option value="name">SORT: NAME</option>
          <option value="recent">SORT: MODIFIED</option>
        </select>
        <span className="grow" />
        <button className={cx('icon-btn', store.loading.units && 'spinning')} onClick={() => void store.refreshUnits(true)} title="Call the roll again">
          <IconRefresh size={15} />
        </button>
        <button className="btn" onClick={() => setAdding(true)}>
          <IconPlus size={14} /> Manual entry
        </button>
      </div>

      {adding && <AddUnit kind={kind} onDone={() => setAdding(false)} />}

      {visible.length === 0 ? (
        <Panel title={kind === 'agents' ? 'No heroes answered' : 'No relics found'} gr="οὐδείς">
          <div className="empty" style={{ textAlign: 'left', lineHeight: 1.8 }}>
            {kind === 'agents' ? (
              <>
                Looked in: {store.state?.system.claudeDir}/agents · each project&apos;s .claude/agents · ~/.claude/plugins · extra agent paths (Claude .md or cagent .yaml).
              </>
            ) : (
              <>Looked in: {store.state?.system.claudeDir}/skills/*/SKILL.md · each project&apos;s .claude/skills · ~/.claude/plugins · extra skill paths.</>
            )}
          </div>
        </Panel>
      ) : (
        <div className={cx('ugrid', kind)}>
          {visible.map((u) => (
            <UnitCard key={u.id} u={u} kind={kind} />
          ))}
        </div>
      )}
    </div>
  );
}
