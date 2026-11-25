import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useStore, type View } from '../store.tsx';
import { CorpMark } from './CorpMark.tsx';
import { IconAgent, IconCommand, IconLog, IconOps, IconSearch, IconSkill, IconSystem, IconRefresh } from './Icons.tsx';
import { ago, cx } from '../lib.ts';
import { THEMES } from '../../shared/types.ts';

export const NAV: { id: View; label: string; jp: string; icon: (p: { size?: number }) => ReactNode }[] = [
  { id: 'command', label: 'Command', jp: '指令', icon: IconCommand },
  { id: 'operations', label: 'Operations', jp: '作戦', icon: IconOps },
  { id: 'agents', label: 'Operatives', jp: '工作員', icon: IconAgent },
  { id: 'skills', label: 'Cyberware', jp: '技能', icon: IconSkill },
  { id: 'log', label: 'Ops Log', jp: '記録', icon: IconLog },
  { id: 'system', label: 'System', jp: '設定', icon: IconSystem },
];

export const VIEW_META: Record<View, { title: string; jp: string; sub: string }> = {
  command: { title: 'Command Overview', jp: '総合指令', sub: 'Orchestration status across all operations' },
  operations: { title: 'Operations', jp: '作戦一覧', sub: 'Projects in the field, queued and on hold' },
  agents: { title: 'Operatives', jp: '工作員名簿', sub: 'Agent roster — user, project, plugin and external' },
  skills: { title: 'Cyberware', jp: '技能モジュール', sub: 'Installed skill modules and their usage' },
  log: { title: 'Ops Log', jp: '作戦記録', sub: 'Chronological signal feed' },
  system: { title: 'System', jp: 'システム設定', sub: 'Scan roots, uplinks and core configuration' },
};

export function Rail() {
  const { view, setView, state } = useStore();
  const counts = useMemo(() => {
    const active = state?.projects.filter((p) => p.status === 'active').length ?? 0;
    return { operations: active } as Partial<Record<View, number>>;
  }, [state]);
  return (
    <nav className="rail">
      <div className="rail-emblem" title={`${state?.config.corpName ?? ''} Corporation`}>
        <CorpMark size={34} />
        <span className="rail-corp">{state?.config.corpName ?? ''}</span>
      </div>
      <div className="rail-nav">
        {NAV.map((n) => (
          <button key={n.id} className={cx('rail-btn', view === n.id && 'on')} onClick={() => setView(n.id)} title={n.label}>
            <n.icon size={20} />
            <span className="rail-label">{n.label}</span>
            <span className="rail-jp jp">{n.jp}</span>
            {counts[n.id] ? <span className="rail-badge mono">{counts[n.id]}</span> : null}
          </button>
        ))}
      </div>
      <div className="rail-foot mono">
        <span className="vert">
          {state?.config.corpName ?? ''} {state?.config.corpJp ?? ''} · TENSHU · v0.1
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
        {now.toLocaleDateString(undefined, { weekday: 'short' })} · {now.getFullYear() + 51}.{p(now.getMonth() + 1)}.{p(now.getDate())} NC
      </div>
    </div>
  );
}

function ThemeSwitch() {
  const { theme, setTheme } = useStore();
  return (
    <div className="theme-switch" role="radiogroup" aria-label="Color scheme">
      {THEMES.map((t) => (
        <button
          key={t.id}
          role="radio"
          aria-checked={theme === t.id}
          className={cx('ts-btn', `ts-${t.id}`, theme === t.id && 'on')}
          onClick={() => setTheme(t.id)}
          title={`${t.name} ${t.jp} — ${t.hint}`}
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
          TENSHU://<span className="red">{view.toUpperCase()}</span> <span className="faint">— {meta.sub}</span>
        </div>
        <h1>
          <span className="glitch" data-text={meta.title}>
            {meta.title}
          </span>
          <span className="jp tb-jp">{meta.jp}</span>
        </h1>
      </div>
      <div className="tb-right">
        <button className="palette-trigger" onClick={onPalette}>
          <IconSearch size={15} />
          <span>Search / command</span>
          <kbd>Ctrl</kbd>
          <kbd>K</kbd>
        </button>
        <button className={cx('icon-btn', busy && 'spinning')} onClick={() => void rescanAll()} title="Full sweep: rescan folders, agents, skills, GitHub">
          <IconRefresh size={16} />
        </button>
        <ThemeSwitch />
        <div className={cx('uplink', online ? 'ok' : 'down')}>
          <span className="dot" />
          <span className="label">{online ? 'CORE LINKED' : 'CORE OFFLINE'}</span>
        </div>
        <Clock />
        <div className="operator">
          <div className="label">Operator</div>
          <div className="op-name">{state?.config.operator ?? '—'}</div>
          <div className="op-clear mono">CLR-Ω</div>
        </div>
      </div>
    </header>
  );
}

export function Ticker() {
  const { state, agents, skills } = useStore();
  const items = useMemo(() => {
    if (!state) return ['ESTABLISHING LINK…'];
    const active = state.projects.filter((p) => p.status === 'active');
    const open = state.projects.reduce((n, p) => n + p.tasks.filter((t) => t.status !== 'done').length, 0);
    const base = [
      `${active.length} OPERATIONS ACTIVE`,
      `${open} DIRECTIVES OPEN`,
      `${agents.length} OPERATIVES ON ROSTER`,
      `${skills.length} CYBERWARE MODULES`,
      `HOST ${state.system.hostname.toUpperCase()}`,
    ];
    const recent = state.activity.slice(0, 8).map((a) => `[${ago(a.at)}] ${a.message.toUpperCase()}`);
    return [...base, ...recent];
  }, [state, agents.length, skills.length]);
  const line = items.map((t, i) => (
    <span key={i} className="tick-item">
      <span className="red">◆</span> {t}
    </span>
  ));
  return (
    <footer className="ticker mono">
      <div className="tick-label">
        <span className="jp">速報</span> LIVE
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
      <div className="kanji">天守</div>
      <div className="sweep" />
      <div className="scan" />
      <div className="noise" />
    </div>
  );
}
