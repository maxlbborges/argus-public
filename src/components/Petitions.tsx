import { useState } from 'react';
import type { Petition } from '../../shared/types.ts';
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

function PetitionCard({ p }: { p: Petition }) {
  const { state, act, openProject } = useStore();
  const [note, setNote] = useState('');
  const labor = state?.projects.find((x) => x.id === p.projectId);
  const k = KIND[p.kind];
  const judge = (status: Petition['status']) => void act(() => api.judgePetition(p.id, { status, ...(note.trim() ? { note } : {}) }));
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
      <div className="petition-actions">
        <input className="input" placeholder="answer (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="btn sm ghost" onClick={() => judge('denied')}>
          {k.no}
        </button>
        <button className="btn sm primary" onClick={() => judge('granted')}>
          {k.yes}
        </button>
      </div>
    </article>
  );
}

/** Petitions to Terra: what Claude and the heroes need from the Archon. Shown at the top of the Agora while any wait. */
export function Petitions() {
  const { state, act } = useStore();
  const [showJudged, setShowJudged] = useState(false);
  const all = state?.petitions ?? [];
  const pending = all.filter((p) => p.status === 'pending');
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
          <PetitionCard key={p.id} p={p} />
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
