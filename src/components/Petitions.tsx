import { useState } from 'react';
import type { Petition, PrChecks } from '../../shared/types.ts';
import { useStore } from '../store.tsx';
import { api } from '../api.ts';
import { ago, cx, isPrLink } from '../lib.ts';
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
  none: 'no CI on this PR',
  unknown: "couldn't read checks",
};

/** One PR's state in words, with gh's error when its checks couldn't be read. */
const checkLabel = (c: PrChecks) => (c.state === 'unknown' && c.error ? `${CHECK_LABEL.unknown}: ${c.error}` : CHECK_LABEL[c.state]);

/** Why the grant button is closed, or undefined when every linked PR's CI is green. `reqError`: the checks request itself failed. */
function gateReason(checks: PrChecks[] | undefined, hasPr: boolean, reqError: string | undefined): string | undefined {
  if (!hasPr) return undefined;
  if (!checks) return reqError ? "CI must pass first: couldn't reach CI checks" : 'Reading CI checks…';
  const bad = checks.find((c) => c.state === 'fail') ?? checks.find((c) => c.state !== 'pass');
  return bad ? `CI must pass first: ${checkLabel(bad)}` : undefined;
}

/** Why a held petition is held, worst first: failing, unreadable, no CI, running, or not read yet. */
type HoldWhy = 'fail' | 'unknown' | 'none' | 'pending' | 'reading';
function holdWhy(checks: PrChecks[] | undefined, reqError: string | undefined): HoldWhy {
  if (!checks || !checks.length) return reqError ? 'unknown' : 'reading';
  for (const s of ['fail', 'unknown', 'none', 'pending'] as const) if (checks.some((c) => c.state === s)) return s;
  return 'pending';
}
const HOLD_LABEL: Record<HoldWhy, (n: number) => string> = {
  fail: (n) => `${n} with failing CI`,
  unknown: (n) => `${n} couldn't read checks`,
  none: (n) => `${n} with no CI on the PR`,
  pending: (n) => `${n} with checks running`,
  reading: (n) => `${n} reading CI`,
};

const FAILED = (bucket: string) => bucket === 'fail' || bucket === 'cancel';
const MARK: Record<string, string> = { pass: '✓', fail: '✕', cancel: '✕', pending: '…', skipping: '·' };

/** CI of each linked PR: failed and cancelled checks first, each linking to its log; running ones next; green and skipped folded into a count. */
function Checks({ list }: { list: PrChecks[] }) {
  return (
    <div className="pr-checks">
      {list.map((c) => {
        const failed = c.checks.filter((x) => FAILED(x.bucket));
        const running = c.checks.filter((x) => x.bucket === 'pending');
        const quiet = c.checks.filter((x) => !FAILED(x.bucket) && x.bucket !== 'pending');
        const passed = quiet.filter((x) => x.bucket === 'pass').length;
        const skipped = quiet.length - passed;
        const item = (x: PrChecks['checks'][number]) =>
          x.link ? (
            <a key={x.name} href={x.link} target="_blank" rel="noreferrer" className={cx('pr-check-item mono', x.bucket)} onClick={(e) => e.stopPropagation()} title="Open its log">
              {MARK[x.bucket] ?? '·'} {x.name}
            </a>
          ) : (
            <span key={x.name} className={cx('pr-check-item mono', x.bucket)}>
              {MARK[x.bucket] ?? '·'} {x.name}
            </span>
          );
        return (
          <div key={c.url} className={cx('pr-check', c.state)}>
            <span className="pr-check-state mono">
              {c.state === 'pass' ? '✓' : c.state === 'fail' ? '✕' : c.state === 'pending' ? '…' : '!'} {checkLabel(c)}
              {c.state === 'fail' && ` · ${failed.length} failed`}
              {c.state === 'pending' && ` · ${running.length} running`}
            </span>
            {failed.length > 0 && <div className="pr-check-failed">{failed.map(item)}</div>}
            {running.length > 0 && <div className="pr-check-running">{running.map(item)}</div>}
            {quiet.length > 0 && (
              <details className="pr-check-quiet" onClick={(e) => e.stopPropagation()}>
                <summary className="mono">
                  {[passed && `✓ ${passed} passed`, skipped && `· ${skipped} skipped`].filter(Boolean).join(' ')}
                </summary>
                <div className="pr-check-quiet-list">{quiet.map(item)}</div>
              </details>
            )}
            {c.error && c.state !== 'unknown' && <span className="mono dim">{c.error}</span>}
          </div>
        );
      })}
    </div>
  );
}

function PetitionCard({ p, checks, held }: { p: Petition; checks?: PrChecks[]; held?: boolean }) {
  const { state, act, openProject, petitionChecksError } = useStore();
  const [note, setNote] = useState('');
  const labor = state?.projects.find((x) => x.id === p.projectId);
  const k = KIND[p.kind];
  const judge = (status: Petition['status']) => void act(() => api.judgePetition(p.id, { status, ...(note.trim() ? { note } : {}) }));
  const hasPr = p.links.some((l) => isPrLink(l.url));
  const blocked = gateReason(checks, hasPr, petitionChecksError);
  // when CI has failed, denying is the likely answer: it becomes the primary action (grant stays closed, with its reason)
  const failing = !!checks?.some((c) => c.state === 'fail');
  return (
    <article className={cx('petition', p.kind, held && 'held', failing && 'ci-failing')}>
      <div className="petition-head">
        <span className="label">{held ? 'Held at the gate' : k.label}</span>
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
      {p.body && !held && <p className="petition-body">{p.body}</p>}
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
        <button className={cx('btn sm', failing ? 'deny-hot' : 'ghost')} onClick={() => judge('denied')}>
          {k.no}
        </button>
        <button className={cx('btn sm', failing ? 'ghost' : 'primary')} onClick={() => judge('granted')} disabled={!!blocked} title={blocked}>
          {k.yes}
        </button>
      </div>
      {blocked && <div className="petition-gate mono">{blocked}</div>}
    </article>
  );
}

/** Petitions to Terra: what Claude and the heroes need from the Archon. Shown at the top of the Agora while any wait. */
export function Petitions() {
  const { state, act, petitionChecks: checks, petitionChecksError, reviewPetitions: pending, heldPetitions: held } = useStore();
  const [showJudged, setShowJudged] = useState(false);
  const [showHeld, setShowHeld] = useState(false);
  // why the held ones wait, worst first, e.g. "1 with failing CI · 1 with no CI on the PR"
  const why = held.map((p) => holdWhy(checks[p.id], petitionChecksError));
  const heldSummary = (['fail', 'unknown', 'none', 'pending', 'reading'] as const)
    .map((w) => ({ w, n: why.filter((x) => x === w).length }))
    .filter((x) => x.n)
    .map((x) => HOLD_LABEL[x.w](x.n))
    .join(' · ');
  // no CI, or CI that can't be read, never turns green by itself: don't let it sit quietly in a closed tray
  const heldWarn = why.some((w) => w === 'none' || w === 'unknown');
  const all = state?.petitions ?? [];
  const judged = all.filter((p) => p.status !== 'pending').slice(0, 6);
  if (!pending.length && !held.length && !showJudged) {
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
      {petitionChecksError && (pending.some((p) => p.links.some((l) => isPrLink(l.url))) || held.length > 0) && (
        <div className="petition-ci-down mono">! couldn&apos;t reach CI checks · {petitionChecksError} · retrying every 30s</div>
      )}
      {held.length > 0 && (
        <div className={cx('held-tray', showHeld && 'open')}>
          <button className={cx('held-head', heldWarn && 'warn')} onClick={() => setShowHeld((v) => !v)} aria-expanded={showHeld}>
            <span className="held-caret mono" aria-hidden>{showHeld ? '▾' : '▸'}</span>
            <span className="label">Held at the gate</span>
            <span className="gr">πύλη</span>
            <span className="mono dim">({held.length})</span>
            <span className="grow" />
            <span className="mono held-why">{heldSummary}</span>
          </button>
          {showHeld && (
            <div className="petition-list">
              {held.map((p) => (
                <PetitionCard key={p.id} p={p} checks={checks[p.id]} held />
              ))}
            </div>
          )}
        </div>
      )}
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
