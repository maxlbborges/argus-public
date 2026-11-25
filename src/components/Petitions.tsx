import { useEffect, useState } from 'react';
import type { Petition, PrChecks } from '../../shared/types.ts';
import { useStore } from '../store.tsx';
import { api } from '../api.ts';
import { ago, cx } from '../lib.ts';
import { Panel } from './bits.tsx';
import { IconLink } from './Icons.tsx';

const KIND: Record<Petition['kind'], { label: string; yes: string; no: string }> = {
  review: { label: 'Asks you to look', yes: 'Reviewed', no: 'Set aside' },
  approval: { label: 'Asks your leave', yes: 'Grant', no: 'Deny' },
  tidings: { label: 'Brings tidings', yes: 'Seen', no: 'Dismiss' },
};

const CHECK_LABEL: Record<PrChecks['state'], string> = {
  pass: 'all checks pass',
  fail: 'checks failing',
  pending: 'checks running',
  none: 'no CI checks on this PR',
  unknown: "couldn't read checks",
};

/** Why the grant button is closed, or undefined when every linked PR's CI is green. */
function gateReason(checks: PrChecks[] | undefined, hasPr: boolean): string | undefined {
  if (!hasPr) return undefined;
  if (!checks) return 'Reading CI checks…';
  const bad = checks.find((c) => c.state !== 'pass');
  return bad ? `CI must pass first: ${CHECK_LABEL[bad.state]}` : undefined;
}

function Checks({ list }: { list: PrChecks[] }) {
  return (
    <div className="pr-checks">
      {list.map((c) => (
        <div key={c.url} className={cx('pr-check', c.state)}>
          <span className="pr-check-state mono">{c.state === 'pass' ? '✓' : c.state === 'fail' ? '✕' : c.state === 'pending' ? '…' : '!'} {CHECK_LABEL[c.state]}</span>
          {c.checks.map((x) => (
            <a key={x.name} href={x.link} target="_blank" rel="noreferrer" className={cx('pr-check-item mono', x.bucket)} onClick={(e) => e.stopPropagation()}>
              {x.bucket === 'pass' ? '✓' : x.bucket === 'fail' || x.bucket === 'cancel' ? '✕' : x.bucket === 'pending' ? '…' : '·'} {x.name}
            </a>
          ))}
          {c.error && <span className="mono dim">{c.error}</span>}
        </div>
      ))}
    </div>
  );
}

function PetitionCard({ p, checks }: { p: Petition; checks?: PrChecks[] }) {
  const { state, act, openProject } = useStore();
  const [note, setNote] = useState('');
  const labor = state?.projects.find((x) => x.id === p.projectId);
  const k = KIND[p.kind];
  const judge = (status: Petition['status']) => void act(() => api.judgePetition(p.id, { status, ...(note.trim() ? { note } : {}) }));
  const hasPr = p.links.some((l) => /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/.test(l.url));
  const blocked = gateReason(checks, hasPr);
  return (
    <article className={cx('petition', p.kind)}>
      <div className="petition-head">
        <span className="label">{k.label}</span>
        <span className="petition-from">from {p.from}</span>
        {labor && (
          <button className="petition-labor red" onClick={() => openProject(labor.id)}>
            {labor.codename}
          </button>
        )}
        <span className="grow" />
        <span className="mono dim">{ago(p.createdAt)} ago</span>
      </div>
      <h4 className="petition-title">{p.title}</h4>
      {p.body && <p className="petition-body">{p.body}</p>}
      {p.links.length > 0 && (
        <div className="petition-links">
          {p.links.map((l) => (
            <a key={l.url} href={l.url} target="_blank" rel="noreferrer" className="btn sm">
              <IconLink size={12} /> {l.label}
            </a>
          ))}
        </div>
      )}
      {checks && checks.length > 0 && <Checks list={checks} />}
      <div className="petition-actions">
        <input className="input" placeholder="answer (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="btn sm ghost" onClick={() => judge('denied')}>
          {k.no}
        </button>
        <button className="btn sm primary" onClick={() => judge('granted')} disabled={!!blocked} title={blocked}>
          {k.yes}
        </button>
      </div>
      {blocked && <div className="petition-gate mono">{blocked}</div>}
    </article>
  );
}

/** Petitions to Terra: what Claude and the heroes need from the Archon. Shown at the top of the Agora while any wait. */
export function Petitions() {
  const { state, act } = useStore();
  const [showJudged, setShowJudged] = useState(false);
  const [checks, setChecks] = useState<Record<string, PrChecks[]>>({});
  const all = state?.petitions ?? [];
  const pending = all.filter((p) => p.status === 'pending');
  const pendingKey = pending.map((p) => p.id).join(',');
  // CI status of linked pull requests: on load, when petitions change, and every 30s while any wait
  useEffect(() => {
    if (!pendingKey) return;
    let stop = false;
    const load = () => void api.petitionChecks().then((c) => !stop && setChecks(c)).catch(() => {});
    load();
    const t = setInterval(load, 30_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [pendingKey]);
  const judged = all.filter((p) => p.status !== 'pending').slice(0, 6);
  if (!pending.length && !showJudged) {
    return judged.length ? (
      <button className="btn sm ghost petitions-history" onClick={() => setShowJudged(true)}>
        Past petitions ({judged.length})
      </button>
    ) : null;
  }
  return (
    <Panel
      title="Petitions to Terra"
      gr="ἱκεσίαι"
      className={cx('petitions', pending.length > 0 && 'waiting')}
      right={
        <>
          <span className="label live-label">
            {pending.length > 0 && <span className="live-dot" aria-hidden />}
            {pending.length} awaiting your judgment
          </span>
          {judged.length > 0 && (
            <button className="btn sm ghost" onClick={() => setShowJudged((v) => !v)}>
              {showJudged ? 'Hide judged' : 'Show judged'}
            </button>
          )}
        </>
      }
    >
      <div className="petition-list">
        {pending.map((p) => (
          <PetitionCard key={p.id} p={p} checks={checks[p.id]} />
        ))}
        {pending.length === 0 && <div className="empty">NO PETITIONS AWAIT YOU</div>}
      </div>
      {showJudged && judged.length > 0 && (
        <ul className="judged">
          {judged.map((p) => (
            <li key={p.id} className={cx('judged-item', p.status)}>
              <span className={cx('mono', p.status === 'granted' ? 'ok' : 'dim')}>{p.status === 'granted' ? '✓' : '✕'}</span>
              <span className="grow ellipsis">
                {p.title} <span className="dim">· {p.from}{p.note ? ` · “${p.note}”` : ''}</span>
              </span>
              <span className="mono dim">{ago(p.decidedAt)} ago</span>
              <button className="btn sm ghost" onClick={() => void act(() => api.judgePetition(p.id, { status: 'pending' }))}>
                Reopen
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
