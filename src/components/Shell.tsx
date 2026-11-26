import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useStore, type View } from '../store.tsx';
import { RealmMark } from './RealmMark.tsx';
import { IconAgent, IconCommand, IconLog, IconOps, IconSearch, IconSkill, IconSystem, IconRefresh } from './Icons.tsx';
import { ago, cx, olympiadLabel } from '../lib.ts';
import { THEMES } from '../../shared/types.ts';

export const NAV: { id: View; label: string; gr: string; icon: (p: { size?: number }) => ReactNode }[] = [
  { id: 'command', label: 'Agora', gr: 'ἀγορά', icon: IconCommand },
  { id: 'operations', label: 'Labors', gr: 'ἆθλοι', icon: IconOps },
  { id: 'agents', label: 'Heroes', gr: 'ἥρωες', icon: IconAgent },
  { id: 'skills', label: 'Relics', gr: 'κειμήλια', icon: IconSkill },
  { id: 'log', label: 'Chronicle', gr: 'χρονικά', icon: IconLog },
  { id: 'system', label: 'Forge', gr: 'χαλκεῖον', icon: IconSystem },
];

export const VIEW_META: Record<View, { title: string; gr: string; sub: string }> = {
  command: { title: 'The Agora', gr: 'ἀγορά', sub: 'Everything Argus sees, gathered in one square' },
  operations: { title: 'Labors', gr: 'ἆθλοι', sub: 'Projects under way, awaiting and at rest' },
  agents: { title: 'Heroes', gr: 'ἥρωες', sub: 'Your agents: user, project, plugin and foreign' },
  skills: { title: 'Relics', gr: 'κειμήλια', sub: 'Skills in the treasury and how often they are wielded' },
  log: { title: 'Chronicle', gr: 'χρονικά', sub: 'Everything that happened, in order' },
  system: { title: 'The Forge', gr: 'χαλκεῖον', sub: 'Where Argus looks, how he listens, how he looks' },
};

export function Rail() {
  const { view, setView, state, live, liveByLabor, liveByRelic, employment, reviewPetitions } = useStore();
  const counts = useMemo(() => {
    const active = state?.projects.filter((p) => p.status === 'active').length ?? 0;
    const working = Math.max(live.filter((l) => l.status === 'working').length, [...employment.values()].filter((e) => e.state === 'working').length);
    // petitions held at the gate (CI not green yet) aren't asking for review, so they don't count
    const petitions = reviewPetitions.length;
    return { command: petitions, operations: active, agents: working, skills: liveByRelic.size } as Partial<Record<View, number>>;
  }, [state, live, liveByRelic, employment, reviewPetitions]);
  return (
    <nav className="rail">
      <div className="rail-emblem" title={`A ${state?.config.realm ?? ''} work`}>
        <RealmMark size={34} />
        <span className="rail-realm">{state?.config.realm ?? ''}</span>
      </div>
      <div className="rail-nav">
        {NAV.map((n) => (
          <button key={n.id} className={cx('rail-btn', view === n.id && 'on')} onClick={() => setView(n.id)} title={n.label}>
            <n.icon size={20} />
            <span className="rail-label">{n.label}</span>
            <span className="rail-gr gr">{n.gr}</span>
            {counts[n.id] ? <span className={cx('rail-badge mono', (n.id === 'command' || n.id === 'agents' || n.id === 'skills' || (n.id === 'operations' && liveByLabor.size > 0)) && 'live')} title={n.id === 'command' ? 'petitions awaiting you' : n.id === 'agents' ? 'heroes in action' : n.id === 'skills' ? 'relics in use' : n.id === 'operations' && liveByLabor.size ? `${liveByLabor.size} labor(s) with a live Claude session` : undefined}>{counts[n.id]}</span> : null}
          </button>
        ))}
      </div>
      <div className="rail-foot mono">
        <span className="vert">
          {state?.config.realm ?? ''} · {state?.config.realmGr ?? ''} · ARGUS · v0.2
        </span>
      </div>
    </nav>
  );
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  const p = (n: number) => String(n).padStart(2, '0');
  return (
    <div className="clock">
      <div className="clock-time mono">
        {p(now.getHours())}
        <span className="blink">:</span>
        {p(now.getMinutes())}
        <span className="sec">{p(now.getSeconds())}</span>
      </div>
      <div className="label">
        {now.toLocaleDateString(undefined, { weekday: 'short' })} · {olympiadLabel(now)} · {p(now.getDate())}.{p(now.getMonth() + 1)}
      </div>
    </div>
  );
}

/** Pending petitions, always visible in the top bar; click to go to the Agora where they wait. */
function PetitionBell() {
  const { setView, reviewPetitions } = useStore();
  const n = reviewPetitions.length;
  if (!n) return null;
  return (
    <button className="petition-bell" onClick={() => setView('command')} title="Petitions awaiting your judgment">
      <span className="live-dot" aria-hidden />
      {n} {n === 1 ? 'petition' : 'petitions'}
    </button>
  );
}

function ThemeSwitch() {
  const { theme, setTheme } = useStore();
  return (
    <div className="theme-switch" role="radiogroup" aria-label="Glaze (color scheme)">
      {THEMES.map((t) => (
        <button
          key={t.id}
          role="radio"
          aria-checked={theme === t.id}
          className={cx('ts-btn', `ts-${t.id}`, theme === t.id && 'on')}
          onClick={() => setTheme(t.id)}
          title={`${t.name} ${t.gr} — ${t.hint}`}
        >
          <span className="ts-swatch" />
        </button>
      ))}
    </div>
  );
}

export function TopBar({ onPalette }: { onPalette: () => void }) {
  const { view, state, online, rescanAll, loading } = useStore();
  const meta = VIEW_META[view];
  const busy = loading.units || loading.discovered || loading.github;
  return (
    <header className="topbar">
      <div className="tb-title">
        <div className="label">
          ARGUS · <span className="red">{NAV.find((n) => n.id === view)?.label ?? view}</span> <span className="faint">— {meta.sub}</span>
        </div>
        <h1>
          <span>{meta.title}</span>
          <span className="gr tb-gr">{meta.gr}</span>
        </h1>
      </div>
      <div className="tb-right">
        <button className="palette-trigger" onClick={onPalette}>
          <IconSearch size={15} />
          <span>Ask the oracle</span>
          <kbd>Ctrl</kbd>
          <kbd>K</kbd>
        </button>
        <button className={cx('icon-btn', busy && 'spinning')} onClick={() => void rescanAll()} title="Full survey: rescan folders, heroes, relics and GitHub">
          <IconRefresh size={16} />
        </button>
        <PetitionBell />
        <ThemeSwitch />
        <div className={cx('uplink', online ? 'ok' : 'down')}>
          <span className="dot" />
          <span className="label">{online ? 'Argus awake' : 'Argus asleep'}</span>
        </div>
        <Clock />
        <div className="operator">
          <div className="label">Archon</div>
          <div className="op-name">{state?.config.operator ?? '—'}</div>
          <div className="op-clear gr">ἄρχων</div>
        </div>
      </div>
    </header>
  );
}

export function Ticker() {
  const { state, agents, skills } = useStore();
  const items = useMemo(() => {
    if (!state) return ['ARGUS IS OPENING HIS EYES…'];
    const active = state.projects.filter((p) => p.status === 'active');
    const open = state.projects.reduce((n, p) => n + p.tasks.filter((t) => t.status !== 'done').length, 0);
    const base = [
      `${active.length} LABORS UNDER WAY`,
      `${open} TRIALS OPEN`,
      `${agents.length} HEROES ON THE ROLL`,
      `${skills.length} RELICS IN THE TREASURY`,
      `WATCHING FROM ${state.system.hostname.toUpperCase()}`,
    ];
    const recent = state.activity.slice(0, 8).map((a) => `[${ago(a.at)}] ${a.message.toUpperCase()}`);
    return [...base, ...recent];
  }, [state, agents.length, skills.length]);
  const line = items.map((t, i) => (
    <span key={i} className="tick-item">
      <span className="red">⁘</span> {t}
    </span>
  ));
  return (
    <footer className="ticker mono">
      <div className="tick-label">
        <span className="gr">φήμη</span> TIDINGS
      </div>
      <div className="tick-track">
        <div className="tick-run">
          {line}
          {line}
        </div>
      </div>
    </footer>
  );
}

export function Toasts() {
  const { toasts } = useStore();
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={cx('toast cut', t.tone)}>
          <div className="toast-title caps">{t.title}</div>
          {t.body && <div className="toast-body mono">{t.body}</div>}
        </div>
      ))}
    </div>
  );
}

export function Atmosphere() {
  return (
    <div className="atmo" aria-hidden>
      <div className="glow" />
      <div className="grid" />
      <div className="inscription gr">ΑΡΓΟΣ</div>
      <div className="frieze meander" />
      <div className="noise" />
    </div>
  );
}
