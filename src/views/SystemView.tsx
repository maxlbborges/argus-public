import { useEffect, useMemo, useRef, useState } from 'react';
import type { Config, RootStatus, SweepReport } from '../../shared/types.ts';
import { useStore } from '../store.tsx';
import { Panel } from '../components/bits.tsx';
import { api } from '../api.ts';
import { cx } from '../lib.ts';
import { THEMES } from '../../shared/types.ts';

const lines = (s: string) => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <button type="button" className={cx('toggle', on && 'on')} onClick={() => onChange(!on)}>
      <span className="tg-track">
        <span className="tg-knob" />
      </span>
      <span className="grow">
        <span className="tg-label">{label}</span>
        <span className="dim tg-hint">{hint}</span>
      </span>
      <span className="mono">{on ? 'ON' : 'OFF'}</span>
    </button>
  );
}

export function SystemView() {
  const { state, rescanAll, refreshState, github, telemetry, theme, setTheme, toast } = useStore();
  const cfg = state?.config;
  const fromCfg = (c: Config) => ({
    operator: c.operator,
    corpName: c.corpName,
    corpJp: c.corpJp,
    scanRoots: c.scanRoots.join('\n'),
    scanDepth: c.scanDepth,
    extraAgentPaths: c.extraAgentPaths.join('\n'),
    extraSkillPaths: c.extraSkillPaths.join('\n'),
    githubUser: c.githubUser,
    telemetry: c.telemetry,
    bootSequence: c.bootSequence,
  });
  type Form = ReturnType<typeof fromCfg>;
  const [f, setF] = useState<Form | null>(null);
  const baseline = useRef<string>('');
  const [phase, setPhase] = useState<'idle' | 'saving' | 'sweeping' | 'done' | 'error'>('idle');
  const [report, setReport] = useState<SweepReport | null>(null);
  const [roots, setRoots] = useState<RootStatus[] | null>(null);
  const [error, setError] = useState('');

  // Sync the form from the server only when the saved config actually changes AND there are no unsaved edits.
  // (State is polled every 20s; resetting on every poll used to wipe whatever you were typing.)
  const cfgKey = cfg ? JSON.stringify(fromCfg(cfg)) : '';
  const dirty = !!f && JSON.stringify(f) !== baseline.current;
  useEffect(() => {
    if (!cfg) return;
    if (!f || !dirty) {
      setF(fromCfg(cfg));
      baseline.current = cfgKey;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfgKey]);

  useEffect(() => {
    void api.roots().then(setRoots).catch(() => {});
  }, [cfgKey]);

  const rootMap = useMemo(() => new Map((report?.roots ?? roots ?? []).map((r) => [r.root, r])), [report, roots]);

  if (!state || !cfg || !f) return null;
  const sys = state.system;

  const save = async () => {
    setError('');
    setPhase('saving');
    const patch: Partial<Config> = {
      operator: f.operator,
      corpName: f.corpName,
      corpJp: f.corpJp,
      scanRoots: lines(f.scanRoots),
      scanDepth: Number(f.scanDepth) || 2,
      extraAgentPaths: lines(f.extraAgentPaths),
      extraSkillPaths: lines(f.extraSkillPaths),
      githubUser: f.githubUser,
      telemetry: f.telemetry,
      bootSequence: f.bootSequence,
    };
    try {
      const { config, changed } = await api.saveConfig(patch);
      // Adopt exactly what the server stored (normalised values), so the form is clean again.
      const next = fromCfg(config);
      baseline.current = JSON.stringify(next);
      setF(next);
      if (changed.length) toast({ title: 'CONFIGURATION COMMITTED', body: changed.join(', '), tone: 'ok' });
      setPhase('sweeping');
      const r = await rescanAll();
      await refreshState();
      if (r) {
        setReport(r);
        setPhase('done');
      } else {
        setPhase('error');
        setError('Sweep failed — is the core still running?');
      }
    } catch (err) {
      setPhase('error');
      setError((err as Error).message);
    }
  };
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF({ ...f, [k]: v });

  return (
    <div className="view system rise">
      <div className="sys-grid">
        <Panel title="Core configuration" jp="中枢設定">
          <div className="grid-2">
            <label className="field">
              <span className="label">Operator callsign</span>
              <input className="input" value={f.operator} onChange={(e) => set('operator', e.target.value)} />
            </label>
            <label className="field">
              <span className="label">Parent corporation</span>
              <input className="input" value={f.corpName} onChange={(e) => set('corpName', e.target.value)} />
            </label>
            <label className="field">
              <span className="label">Corporation kanji</span>
              <input className="input" value={f.corpJp} onChange={(e) => set('corpJp', e.target.value)} />
            </label>
            <label className="field">
              <span className="label">Scan depth (1-5)</span>
              <input className="input" type="number" min={1} max={5} value={f.scanDepth} onChange={(e) => set('scanDepth', Number(e.target.value))} />
            </label>
            <label className="field" style={{ gridColumn: '1 / -1' }}>
              <span className="label">Scan roots — one per line, ~ = your home folder</span>
              <textarea className="textarea" rows={Math.max(4, lines(f.scanRoots).length + 1)} value={f.scanRoots} onChange={(e) => set('scanRoots', e.target.value)} />
              {rootMap.size > 0 && (
                <ul className="root-list mono">
                  {lines(f.scanRoots).map((r) => {
                    const st = rootMap.get(r);
                    return (
                      <li key={r} className={cx(!st ? 'pending' : st.exists ? 'ok' : 'missing')} title={st?.path}>
                        <span className="rl-dot" />
                        <span className="grow ellipsis">{r}</span>
                        <span>{!st ? 'not saved yet' : st.exists ? `${st.found} project${st.found === 1 ? '' : 's'}` : 'folder not found'}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
              <span className="mono faint hint">Folders containing .git, package.json, pyproject.toml, requirements.txt, Cargo.toml, go.mod, CLAUDE.md… become discovered signals.</span>
            </label>
            <label className="field">
              <span className="label">Extra agent paths</span>
              <textarea className="textarea" rows={Math.max(3, lines(f.extraAgentPaths).length + 1)} value={f.extraAgentPaths} onChange={(e) => set('extraAgentPaths', e.target.value)} placeholder="~/.cagent" />
              <span className="mono faint hint">Claude agent .md files or cagent .yaml</span>
            </label>
            <label className="field">
              <span className="label">Extra skill paths</span>
              <textarea className="textarea" rows={Math.max(3, lines(f.extraSkillPaths).length + 1)} value={f.extraSkillPaths} onChange={(e) => set('extraSkillPaths', e.target.value)} placeholder="~/my-skills" />
              <span className="mono faint hint">Folders of skills (each with SKILL.md)</span>
            </label>
            <label className="field">
              <span className="label">GitHub user</span>
              <input className="input" value={f.githubUser} onChange={(e) => set('githubUser', e.target.value)} placeholder="your-handle" />
            </label>
            <div className="field">
              <span className="label">GitHub token</span>
              <div className={cx('mono token-state', github?.authenticated && 'ok')}>
                {github?.authenticated ? '● GITHUB_TOKEN loaded from .env' : '○ none — public repos only. Add GITHUB_TOKEN=… to .env and restart'}
              </div>
            </div>
          </div>
          <div className="hr" />
          <Toggle
            on={f.telemetry}
            onChange={(v) => set('telemetry', v)}
            label="Session telemetry"
            hint="Read ~/.claude/projects transcripts locally to count agent & skill runs. Nothing leaves this machine."
          />
          <Toggle on={f.bootSequence} onChange={(v) => set('bootSequence', v)} label="Boot sequence" hint="Play the corporate intro + boot animation once per browser session." />
          <div className="commit-bar">
            <span className={cx('commit-state mono', phase, dirty && phase === 'idle' && 'dirty')}>
              {phase === 'saving' && '▸ writing configuration…'}
              {phase === 'sweeping' && '▸ sweeping folders, roster, telemetry, uplink…'}
              {phase === 'done' && report && `✓ committed · sweep ${report.ms}ms`}
              {phase === 'error' && `✕ ${error}`}
              {phase === 'idle' && (dirty ? '● unsaved changes' : 'no pending changes')}
            </span>
            {dirty && phase !== 'saving' && phase !== 'sweeping' && (
              <button
                className="btn ghost sm"
                onClick={() => {
                  setF(fromCfg(cfg));
                  baseline.current = cfgKey;
                }}
              >
                Discard
              </button>
            )}
            <button className="btn primary" disabled={phase === 'saving' || phase === 'sweeping'} onClick={() => void save()}>
              {phase === 'saving' || phase === 'sweeping' ? 'Working…' : dirty ? 'Commit & sweep' : 'Sweep now'}
            </button>
          </div>
          {report && phase === 'done' && (
            <div className="sweep-report mono">
              <div>
                <span className="faint">REPOS</span>
                <b>{report.discovered}</b>
              </div>
              <div>
                <span className="faint">AGENTS</span>
                <b>{report.agents}</b>
              </div>
              <div>
                <span className="faint">SKILLS</span>
                <b>{report.skills}</b>
              </div>
              <div>
                <span className="faint">TRANSCRIPTS</span>
                <b>{report.transcripts}</b>
              </div>
              <div>
                <span className="faint">GITHUB</span>
                <b>{report.github}</b>
              </div>
              <div>
                <span className="faint">CLAUDE DIR</span>
                <b className={report.claudeDirFound ? '' : 'amber'}>{report.claudeDirFound ? 'found' : 'not found'}</b>
              </div>
            </div>
          )}
        </Panel>

        <div className="sys-side">
          <Panel title="Color scheme" jp="配色">
            <div className="theme-cards">
              {THEMES.map((t) => (
                <button key={t.id} className={cx('theme-card', `ts-${t.id}`, theme === t.id && 'on')} onClick={() => setTheme(t.id)}>
                  <span className="tc-swatches">
                    <i /> <i /> <i /> <i />
                  </span>
                  <span className="tc-name">
                    {t.name} <span className="jp">{t.jp}</span>
                  </span>
                  <span className="dim tc-hint">{t.hint}</span>
                </button>
              ))}
            </div>
          </Panel>
          <Panel title="Host diagnostics" jp="診断">
            <dl className="diag mono">
              <dt>HOST</dt>
              <dd>{sys.hostname}</dd>
              <dt>PLATFORM</dt>
              <dd>{sys.platform}</dd>
              <dt>NODE</dt>
              <dd>{sys.node}</dd>
              <dt>HOME</dt>
              <dd>{sys.home}</dd>
              <dt>CLAUDE DIR</dt>
              <dd className={sys.claudeDirFound ? '' : 'amber'}>
                {sys.claudeDir} {sys.claudeDirFound ? '' : '(not found)'}
              </dd>
              <dt>DATASTORE</dt>
              <dd>{sys.dataFile}</dd>
              <dt>CORE UPTIME</dt>
              <dd>{Math.floor(sys.uptimeSec / 60)}m {sys.uptimeSec % 60}s</dd>
              <dt>TELEMETRY</dt>
              <dd>{telemetry?.enabled ? `${telemetry.scannedFiles} transcripts` : 'off'}</dd>
            </dl>
          </Panel>
          <Panel title="Field manual" jp="手引">
            <ul className="manual">
              <li>
                <kbd>Ctrl</kbd> <kbd>K</kbd> command palette — jump to any operation, operative or module.
              </li>
              <li>Click a directive's box to cycle TODO → ENGAGED → DONE.</li>
              <li>Track discovered repos from OPERATIONS; git and Claude-session signals attach by path.</li>
              <li>Project-scoped agents/skills (.claude/ inside a tracked repo) orbit their operation in the topology.</li>
              <li>
                Your data lives in <span className="red">data/db.json</span> — plain JSON, safe to back up or version.
              </li>
            </ul>
          </Panel>
        </div>
      </div>
    </div>
  );
}
