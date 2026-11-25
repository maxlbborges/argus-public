import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AgentUnit, DiscoveredProject, GithubState, LiveAgent, LiveRelic, LiveSession, SkillUnit, StatePayload, SweepReport, Telemetry, ThemeId } from '../shared/types.ts';
import { applyTheme, currentTheme } from './theme.ts';
import { api } from './api.ts';
import { heroForLive, LAST_EMPLOYED_MS, laborForWork, normPath } from './lib.ts';

export type View = 'command' | 'operations' | 'agents' | 'skills' | 'log' | 'system';

/** Where a hero is employed, as shown in Companies and on the map. */
export interface Employment {
  projectId: string;
  state: 'working' | 'returned' | 'last';
  task: string;
  step?: string;
  startedAt?: string;
  at: string;
}

export interface Toast {
  id: number;
  title: string;
  body?: string;
  tone?: 'ok' | 'warn' | 'err';
}

interface Store {
  state: StatePayload | null;
  discovered: DiscoveredProject[];
  agents: AgentUnit[];
  skills: SkillUnit[];
  telemetry: Telemetry | null;
  github: GithubState | null;
  /** Subagents working right now or just returned (polled every few seconds). */
  live: LiveAgent[];
  /** Hero (agent unit id) → what that hero is doing now. */
  liveByHero: Map<string, LiveAgent>;
  /** Claude Code sessions working right now. */
  liveSessions: LiveSession[];
  /** Labor (project id) → the live session working in its folder. */
  liveByLabor: Map<string, LiveSession>;
  /** Relic (skill unit id) → its use in the last few minutes. */
  liveByRelic: Map<string, LiveRelic>;
  liveRelics: LiveRelic[];
  /** Hero (agent unit id) → where it is employed: working now, just returned, or its last task in the past day. */
  employment: Map<string, Employment>;
  online: boolean;
  loading: { units: boolean; discovered: boolean; github: boolean };
  view: View;
  setView: (v: View) => void;
  openProjectId: string | null;
  openProject: (id: string | null) => void;
  creating: boolean;
  setCreating: (v: boolean) => void;
  refreshState: () => Promise<void>;
  refreshDiscovered: (force?: boolean) => Promise<void>;
  refreshUnits: (force?: boolean) => Promise<void>;
  refreshGithub: (force?: boolean) => Promise<void>;
  rescanAll: () => Promise<SweepReport | undefined>;
  /** Run a mutation, refresh state, toast on failure. */
  act: <T>(fn: () => Promise<T>, success?: string) => Promise<T | undefined>;
  theme: ThemeId;
  setTheme: (t: ThemeId) => void;
  toasts: Toast[];
  toast: (t: Omit<Toast, 'id'>) => void;
}

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<StatePayload | null>(null);
  const [discovered, setDiscovered] = useState<DiscoveredProject[]>([]);
  const [units, setUnits] = useState<{ agents: AgentUnit[]; skills: SkillUnit[] }>({ agents: [], skills: [] });
  const [telemetry, setTelemetry] = useState<Telemetry | null>(null);
  const [github, setGithub] = useState<GithubState | null>(null);
  const [live, setLive] = useState<LiveAgent[]>([]);
  const [liveSessions, setLiveSessions] = useState<LiveSession[]>([]);
  const [liveRelics, setLiveRelics] = useState<LiveRelic[]>([]);
  const workingIds = useRef<Set<string>>(new Set());
  const petitionsStamp = useRef<string | undefined>(undefined);
  const seenPetitions = useRef<Set<string> | null>(null);
  const [online, setOnline] = useState(true);
  const [loading, setLoading] = useState({ units: false, discovered: false, github: false });
  const [view, setViewRaw] = useState<View>(() => (location.hash.slice(1) as View) || 'command');
  const [openProjectId, openProject] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [theme, setThemeState] = useState<ThemeId>(currentTheme);
  const toastId = useRef(0);

  const toast = useCallback((t: Omit<Toast, 'id'>) => {
    const id = ++toastId.current;
    setToasts((xs) => [...xs.slice(-3), { ...t, id }]);
    setTimeout(() => setToasts((xs) => xs.filter((x) => x.id !== id)), 3800);
  }, []);

  const setView = useCallback((v: View) => {
    setViewRaw(v);
    history.replaceState(null, '', `#${v}`);
  }, []);

  const setTheme = useCallback((t: ThemeId) => {
    applyTheme(t);
    setThemeState(t);
    void api.saveConfig({ theme: t }).catch(() => {});
  }, []);

  const refreshState = useCallback(async () => {
    try {
      const s = await api.state();
      setState(s);
      // The saved theme wins unless the URL forces one (?theme=…).
      if (!new URLSearchParams(location.search).has('theme') && s.config.theme) {
        applyTheme(s.config.theme);
        setThemeState(s.config.theme);
      }
      setOnline(true);
    } catch {
      setOnline(false);
    }
  }, []);

  const refreshDiscovered = useCallback(async (force?: boolean) => {
    setLoading((l) => ({ ...l, discovered: true }));
    try {
      setDiscovered(await api.discovered(force));
    } catch {
      /* offline */
    } finally {
      setLoading((l) => ({ ...l, discovered: false }));
    }
  }, []);

  const refreshUnits = useCallback(async (force?: boolean) => {
    setLoading((l) => ({ ...l, units: true }));
    try {
      const [u, t] = await Promise.all([api.units(force), api.telemetry(force)]);
      setUnits(u);
      setTelemetry(t);
    } catch {
      /* offline */
    } finally {
      setLoading((l) => ({ ...l, units: false }));
    }
  }, []);

  const refreshGithub = useCallback(async (force?: boolean) => {
    setLoading((l) => ({ ...l, github: true }));
    try {
      setGithub(await api.github(force));
    } catch {
      /* offline */
    } finally {
      setLoading((l) => ({ ...l, github: false }));
    }
  }, []);

  const rescanAll = useCallback(async (): Promise<SweepReport | undefined> => {
    setLoading({ units: true, discovered: true, github: true });
    try {
      // Server re-indexes everything in one pass; then pull the fresh caches.
      const report = await api.sweep();
      await Promise.all([refreshDiscovered(), refreshUnits(), refreshGithub(), refreshState()]);
      toast({ title: 'SURVEY COMPLETE', body: `${report.discovered} repos · ${report.agents} heroes · ${report.skills} relics · ${report.ms}ms`, tone: 'ok' });
      return report;
    } catch (err) {
      toast({ title: 'SURVEY FAILED', body: (err as Error).message, tone: 'err' });
      return undefined;
    } finally {
      setLoading({ units: false, discovered: false, github: false });
    }
  }, [refreshDiscovered, refreshUnits, refreshGithub, refreshState, toast]);

  const act = useCallback(
    async <T,>(fn: () => Promise<T>, success?: string) => {
      try {
        const r = await fn();
        await refreshState();
        if (success) toast({ title: success, tone: 'ok' });
        return r;
      } catch (err) {
        toast({ title: 'THE FATES REFUSE', body: (err as Error).message, tone: 'err' });
        return undefined;
      }
    },
    [refreshState, toast],
  );

  useEffect(() => {
    void refreshState();
    void refreshDiscovered();
    void refreshUnits();
    void refreshGithub();
    const t = setInterval(() => void refreshState(), 20_000);
    const onHash = () => setViewRaw((location.hash.slice(1) as View) || 'command');
    window.addEventListener('hashchange', onHash);
    return () => {
      clearInterval(t);
      window.removeEventListener('hashchange', onHash);
    };
  }, [refreshState, refreshDiscovered, refreshUnits, refreshGithub]);

  // Heroes at work: poll the live list. When one finishes, re-read usage counts so its run count goes up right away.
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const { agents: list, sessions, relics, petitionsStamp: pStamp } = await api.live();
        if (stop) return;
        if (pStamp !== undefined && petitionsStamp.current !== undefined && pStamp !== petitionsStamp.current) void refreshState();
        petitionsStamp.current = pStamp;
        setLive(list);
        setLiveSessions(sessions);
        setLiveRelics(relics);
        const nowWorking = new Set(list.filter((l) => l.status === 'working').map((l) => l.id));
        const finished = [...workingIds.current].some((id) => !nowWorking.has(id));
        workingIds.current = nowWorking;
        if (finished) {
          const [u, t] = await Promise.all([api.units(false, true), api.telemetry()]);
          if (!stop) {
            setUnits(u);
            setTelemetry(t);
          }
        }
      } catch {
        /* offline */
      }
    };
    void tick();
    const t = setInterval(() => void tick(), 4_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [refreshState]);

  // A toast for every new petition that arrives while ARGUS is open (not for the ones already there on load).
  useEffect(() => {
    if (!state) return;
    const ids = new Set(state.petitions.map((p) => p.id));
    if (seenPetitions.current) {
      for (const p of state.petitions) {
        if (p.status === 'pending' && !seenPetitions.current.has(p.id)) toast({ title: `PETITION FROM ${p.from.toUpperCase()}`, body: p.title, tone: 'warn' });
      }
    }
    seenPetitions.current = ids;
  }, [state, toast]);

  /** Agents found on disk, plus the guild's session heroes (the main Claude session itself, e.g. prometheus). */
  const allAgents = useMemo<AgentUnit[]>(() => {
    const sessionHeroes = (state?.config.guild ?? [])
      .filter((g) => g.session && !units.agents.some((a) => a.name.toLowerCase() === g.name.toLowerCase()))
      .map((g) => ({
        id: `session:${g.name}`,
        name: g.name,
        description: 'The main Claude session, working with you directly. Employed wherever a Claude Code session is at work.',
        tools: [],
        scope: 'user' as const,
        format: 'manual' as const,
      }));
    return [...sessionHeroes, ...units.agents];
  }, [units.agents, state]);

  const liveByHero = useMemo(() => {
    const m = new Map<string, LiveAgent>();
    for (const l of live) {
      const hero = heroForLive(l, allAgents);
      // the working entry wins over an older returned one for the same hero
      if (hero && (!m.has(hero.id) || (l.status === 'working' && m.get(hero.id)!.status !== 'working'))) m.set(hero.id, l);
    }
    return m;
  }, [live, allAgents]);

  const employment = useMemo(() => {
    const m = new Map<string, Employment>();
    const projects = state?.projects ?? [];
    const now = Date.now();
    // session heroes: the newest live session that belongs to a labor, else the newest session there in the past day
    for (const g of (state?.config.guild ?? []).filter((x) => x.session)) {
      const id = allAgents.find((a) => a.name.toLowerCase() === g.name.toLowerCase())?.id;
      if (!id) continue;
      // a session works in its own folder: that wins; the prompt only helps when the folder belongs to no labor
      // (prompts often mention other projects, e.g. "why is themis always on example-app?" asked from the ARGUS folder)
      const liveHit = liveSessions
        .map((s) => ({ s, p: laborForWork(s.cwd, '', projects) ?? laborForWork(undefined, s.prompt ?? '', projects) }))
        .find((x) => x.p);
      if (liveHit) {
        m.set(id, { projectId: liveHit.p!.id, state: 'working', task: liveHit.s.prompt ?? 'Working in the session', step: liveHit.s.lastAction, at: liveHit.s.lastAt });
        continue;
      }
      const past = (telemetry?.sessions ?? [])
        .filter((s) => now - new Date(s.last).getTime() < LAST_EMPLOYED_MS)
        .map((s) => ({ s, p: laborForWork(s.cwd, '', projects) }))
        .find((x) => x.p);
      if (past) m.set(id, { projectId: past.p!.id, state: 'last', task: `${past.s.sessions} session${past.s.sessions === 1 ? '' : 's'} here`, at: past.s.last });
    }
    for (const a of units.agents) {
      const l = liveByHero.get(a.id);
      if (l) {
        const p = laborForWork(l.cwd, l.description, projects);
        if (p) m.set(a.id, { projectId: p.id, state: l.status, task: l.description, step: l.lastAction, startedAt: l.startedAt, at: l.lastAt });
        continue;
      }
      const t = a.lastTask;
      if (t && now - new Date(t.at).getTime() < LAST_EMPLOYED_MS) {
        const p = laborForWork(t.cwd, t.description, projects);
        if (p) m.set(a.id, { projectId: p.id, state: 'last', task: t.description, at: t.at });
      }
    }
    return m;
  }, [units.agents, allAgents, liveByHero, liveSessions, telemetry, state]);

  const liveByLabor = useMemo(() => {
    const m = new Map<string, LiveSession>();
    for (const p of state?.projects ?? []) {
      if (!p.path) continue;
      const root = normPath(p.path);
      const hit = liveSessions.find((l) => {
        const c = normPath(l.cwd);
        return c === root || c.startsWith(root + '/');
      });
      if (hit) m.set(p.id, hit);
    }
    return m;
  }, [liveSessions, state]);

  const liveByRelic = useMemo(() => {
    const m = new Map<string, LiveRelic>();
    for (const r of liveRelics) {
      const n = r.name.toLowerCase();
      for (const sk of units.skills) {
        if (sk.name.toLowerCase() === n || `${sk.owner ?? ''}:${sk.name}`.toLowerCase() === n) m.set(sk.id, r);
      }
    }
    return m;
  }, [liveRelics, units.skills]);

  const value = useMemo<Store>(
    () => ({
      state, discovered, agents: allAgents, skills: units.skills, telemetry, github, live, liveByHero, liveSessions, liveByLabor, liveByRelic, liveRelics, employment, online, loading,
      view, setView, openProjectId, openProject, creating, setCreating,
      refreshState, refreshDiscovered, refreshUnits, refreshGithub, rescanAll, act, theme, setTheme, toasts, toast,
    }),
    [state, discovered, units, allAgents, telemetry, github, live, liveByHero, liveSessions, liveByLabor, liveByRelic, liveRelics, employment, online, loading, view, setView, openProjectId, creating,
      refreshState, refreshDiscovered, refreshUnits, refreshGithub, rescanAll, act, theme, setTheme, toasts, toast],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore outside provider');
  return s;
}
