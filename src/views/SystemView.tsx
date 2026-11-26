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
    realm: c.realm,
    realmGr: c.realmGr,
    scanRoots: c.scanRoots.join('\n'),
    scanDepth: c.scanDepth,
    extraAgentPaths: c.extraAgentPaths.join('\n'),
    extraSkillPaths: c.extraSkillPaths.join('\n'),
    githubUser: c.githubUser,
    telemetry: c.telemetry,
    bootSequence: c.bootSequence,
    petitionGreenOnly: c.petitionGreenOnly !== false,
    guild: (c.guild ?? []).map((g) => `${g.name}: ${g.role}${g.session ? ' (session)' : ''}`).join('\n'),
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
      realm: f.realm,
      realmGr: f.realmGr,
      scanRoots: lines(f.scanRoots),
      scanDepth: Number(f.scanDepth) || 2,
      extraAgentPaths: lines(f.extraAgentPaths),
      extraSkillPaths: lines(f.extraSkillPaths),
      githubUser: f.githubUser,
      telemetry: f.telemetry,
      bootSequence: f.bootSequence,
      petitionGreenOnly: f.petitionGreenOnly,
      guild: lines(f.guild).map((l) => {
        const [name, ...rest] = l.split(':');
        const role = rest.join(':').trim();
        const session = /\(session\)\s*$/i.test(role);
        return { name: (name ?? '').trim(), role: role.replace(/\s*\(session\)\s*$/i, ''), ...(session ? { session: true } : {}) };
      }),
    };
    try {
      const { config, changed } = await api.saveConfig(patch);
      // Adopt exactly what the server stored (normalised values), so the form is clean again.
      const next = fromCfg(config);
      baseline.current = JSON.stringify(next);
      setF(next);
      if (changed.length) toast({ title: 'RECAST IN THE FORGE', body: changed.join(', '), tone: 'ok' });
      setPhase('sweeping');
      const r = await rescanAll();
      await refreshState();
      if (r) {
        setReport(r);
        setPhase('done');
      } else {
        setPhase('error');
        setError('Survey failed. Is Argus still awake (the API running)?');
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
        <Panel title="The anvil" gr="ἄκμων">
          <div className="grid-2">
            <label className="field">
              <span className="label">Archon (your name)</span>
              <input className="input" value={f.operator} onChange={(e) => set('operator', e.target.value)} />
            </label>
            <label className="field">
              <span className="label">Realm</span>
              <input className="input" value={f.realm} onChange={(e) => set('realm', e.target.value)} placeholder="TERRA" />
            </label>
            <label className="field">
              <span className="label">Realm in Greek</span>
              <input className="input gr" value={f.realmGr} onChange={(e) => set('realmGr', e.target.value)} placeholder="ΓΑΙΑ" />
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
              <span className="mono faint hint">Folders containing .git, package.json, pyproject.toml, requirements.txt, Cargo.toml, go.mod, CLAUDE.md… are spotted by Argus as unclaimed labors.</span>
            </label>
            <label className="field">
              <span className="label">Extra hero paths</span>
              <textarea className="textarea" rows={Math.max(3, lines(f.extraAgentPaths).length + 1)} value={f.extraAgentPaths} onChange={(e) => set('extraAgentPaths', e.target.value)} placeholder="~/.cagent" />
              <span className="mono faint hint">Claude agent .md files or cagent .yaml</span>
            </label>
            <label className="field">
              <span className="label">Extra relic paths</span>
              <textarea className="textarea" rows={Math.max(3, lines(f.extraSkillPaths).length + 1)} value={f.extraSkillPaths} onChange={(e) => set('extraSkillPaths', e.target.value)} placeholder="~/my-skills" />
              <span className="mono faint hint">Folders of skills (each with SKILL.md)</span>
            </label>
            <label className="field" style={{ gridColumn: '1 / -1' }}>
              <span className="label">The guild: heroes who serve every labor, one per line as name: function</span>
              <textarea className="textarea" rows={Math.max(3, lines(f.guild).length + 1)} value={f.guild} onChange={(e) => set('guild', e.target.value)} placeholder={'prometheus: Lead (session)\nthemis: Tests\nhephaestus: Forge\natlas: Infrastructure'} />
              <span className="mono faint hint">Each name is an agent in ~/.claude/agents; mark the main Claude session&apos;s hero with (session). ARGUS places each hero under the labor it is employed on, and always keeps the guild on the map.</span>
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
            label="The oracle's ear"
            hint="Read ~/.claude/projects transcripts locally to count hero and relic use. Nothing leaves this machine."
          />
          <Toggle on={f.bootSequence} onChange={(v) => set('bootSequence', v)} label="Opening rite" hint="Play the realm intro and Argus waking up, once per browser session." />
          <Toggle
            on={f.petitionGreenOnly}
            onChange={(v) => set('petitionGreenOnly', v)}
            label="Petition me only when CI is green"
            hint="A petition about a pull request waits at the gate until every check passes, then asks for review. Granting always needs green CI, whatever this says."
          />
          <div className="commit-bar">
            <span className={cx('commit-state mono', phase, dirty && phase === 'idle' && 'dirty')}>
              {phase === 'saving' && '❧ striking the anvil…'}
              {phase === 'sweeping' && '❧ surveying folders, heroes, relics and the messenger…'}
              {phase === 'done' && report && `✓ recast · survey ${report.ms}ms`}
              {phase === 'error' && `✕ ${error}`}
              {phase === 'idle' && (dirty ? '● unsaved changes' : 'nothing on the anvil')}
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
              {phase === 'saving' || phase === 'sweeping' ? 'Working…' : dirty ? 'Recast & survey' : 'Survey now'}
            </button>
          </div>
          {report && phase === 'done' && (
            <div className="sweep-report mono">
              <div>
                <span className="faint">REPOS</span>
                <b>{report.discovered}</b>
              </div>
              <div>
                <span className="faint">HEROES</span>
                <b>{report.agents}</b>
              </div>
              <div>
                <span className="faint">RELICS</span>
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
          <Panel title="Glaze" gr="βαφή">
            <div className="theme-cards">
              {THEMES.map((t) => (
                <button key={t.id} className={cx('theme-card', `ts-${t.id}`, theme === t.id && 'on')} onClick={() => setTheme(t.id)}>
                  <span className="tc-swatches">
                    <i /> <i /> <i /> <i />
                  </span>
                  <span className="tc-name">
                    {t.name} <span className="gr">{t.gr}</span>
                  </span>
                  <span className="dim tc-hint">{t.hint}</span>
                </button>
              ))}
            </div>
          </Panel>
          <Panel title="The hearth" gr="ἑστία">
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
              <dt>ARCHIVE</dt>
              <dd>{sys.dataFile}</dd>
              <dt>AWAKE FOR</dt>
              <dd>{Math.floor(sys.uptimeSec / 60)}m {sys.uptimeSec % 60}s</dd>
              <dt>ORACLE'S EAR</dt>
              <dd>{telemetry?.enabled ? `${telemetry.scannedFiles} transcripts` : 'off'}</dd>
            </dl>
          </Panel>
          <Panel title="Counsel" gr="συμβουλή">
            <ul className="manual">
              <li>
                <kbd>Ctrl</kbd> <kbd>K</kbd> asks the oracle: jump to any labor, hero or relic.
              </li>
              <li>Click a trial's box to cycle AHEAD → TAKEN UP → WON.</li>
              <li>Claim unclaimed repos from LABORS; git and Claude-session omens attach by path.</li>
              <li>Project-scoped heroes and relics (.claude/ inside a claimed repo) circle their labor on the map.</li>
              <li>
                Your archive lives in <span className="red">data/db.json</span>: plain JSON, safe to back up or version.
              </li>
            </ul>
          </Panel>
        </div>
      </div>
    </div>
  );
}
