import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AgentUnit, DiscoveredProject, GithubState, LiveAgent, LiveRelic, LiveSession, Petition, PrChecks, SkillUnit, StatePayload, SweepReport, Telemetry, ThemeId } from '../shared/types.ts';
import { applyTheme, currentTheme } from './theme.ts';
import { api } from './api.ts';
import { echoUnitId, fireUnitId, heroForLive, isPrLink, LAST_EMPLOYED_MS, laborForWork, normPath, roman, sessionHeroName, stickySlots, type Slot } from './lib.ts';

/** How long a main session's slot (Prometheus, Fire · II…) stays reserved after it was last seen at work: turns end and start again. */
const SESSION_GRACE_MS = 10 * 60_000;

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
  /** Live session id → the unit standing in for it: "Prometheus" or "Fire of Prometheus · II". */
  sessionNames: Map<string, string>;
  /** Fire or numbered echo (unit id) → the hero it is a copy of, e.g. "Fire of Prometheus · II" → prometheus. */
  copies: Map<string, { of: string; kind: 'fire' | 'echo' }>;
  /** Subagent run (live agent id) → the hero unit it is. Session heroes never get a run. */
  heroOfRun: Map<string, string>;
  /** Relic (skill unit id) → its use in the last few minutes. */
  liveByRelic: Map<string, LiveRelic>;
  liveRelics: LiveRelic[];
  /** Hero (agent unit id) → where it is employed: working now, just returned, or its last task in the past day. */
  employment: Map<string, Employment>;
  /** Pending petition id → CI of each pull request it links (polled while any wait). */
  petitionChecks: Record<string, PrChecks[]>;
  /** Set when the checks request itself failed (API down, server error): no card should keep saying "reading…". */
  petitionChecksError?: string;
  /** Pending petitions asking for review now: what the badges and tallies count. */
  reviewPetitions: Petition[];
  /** Pending petitions held at the gate until their PR's CI is green ("Petition me only when CI is green"). */
  heldPetitions: Petition[];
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
  /** Live session id → its slot: 1 is the session hero himself, 2+ the number of his Fire. Sticky while the session lives. */
  const sessionSlots = useRef<Map<string, Slot>>(new Map());
  /** Hero (agent unit id) → its working runs' slots (live agent id → slot): 1 is the hero, 2+ its numbered echo. */
  const heroSlots = useRef<Map<string, Map<string, Slot>>>(new Map());
  const petitionsStamp = useRef<string | undefined>(undefined);
  const seenPetitions = useRef<Set<string> | null>(null);
  /** Pending petitions seen held at the gate with their CI read: when one turns green, its toast says so. */
  const heldAtGate = useRef<Set<string>>(new Set());
  const [petitionChecks, setPetitionChecks] = useState<Record<string, PrChecks[]>>({});
  const [petitionChecksError, setPetitionChecksError] = useState<string | undefined>(undefined);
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

  // CI of the pull requests linked from pending petitions: on load, whenever the pending set changes, and every 30s
  // while any wait. The server caches each PR's reading (25s while checks run, 60s otherwise), so this never hammers gh.
  const prPendingKey = (state?.petitions ?? [])
    .filter((p) => p.status === 'pending' && p.links.some((l) => isPrLink(l.url)))
    .map((p) => p.id)
    .join(',');
  useEffect(() => {
    if (!prPendingKey) return;
    let stop = false;
    const load = () =>
      void api
        .petitionChecks()
        .then((c) => {
          if (stop) return;
          setPetitionChecks(c);
          setPetitionChecksError(undefined);
        })
        .catch((err: Error) => !stop && setPetitionChecksError(err.message || 'request failed'));
    load();
    const t = setInterval(load, 30_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [prPendingKey]);

  /**
   * Pending petitions split into the review queue and those held at the gate. With "Petition me only when CI is green"
   * on, a petition with a linked PR waits at the gate until every linked PR's checks pass (not yet read counts as not
   * green). Petitions without a PR, and everything when the rule is off, go straight to review.
   */
  const { reviewPetitions, heldPetitions } = useMemo(() => {
    const pending = (state?.petitions ?? []).filter((p) => p.status === 'pending');
    if (state?.config.petitionGreenOnly === false) return { reviewPetitions: pending, heldPetitions: [] as Petition[] };
    const green = (p: Petition) => {
      const c = petitionChecks[p.id];
      return !!c && c.length > 0 && c.every((x) => x.state === 'pass');
    };
    const held = pending.filter((p) => p.links.some((l) => isPrLink(l.url)) && !green(p));
    return { reviewPetitions: pending.filter((p) => !held.includes(p)), heldPetitions: held };
  }, [state, petitionChecks]);

  // A toast for every petition that enters the review queue while ARGUS is open: a new one, or a held one whose CI just
  // turned green. Not for the ones already there on load, and never for a petition still held at the gate.
  useEffect(() => {
    if (!state) return;
    if (!seenPetitions.current) {
      seenPetitions.current = new Set(state.petitions.map((p) => p.id));
      return;
    }
    const seen = seenPetitions.current;
    // with the rule off nothing is held, and turning it off isn't a release
    if (state.config.petitionGreenOnly === false) heldAtGate.current.clear();
    // held with its CI actually read (not merely "not read yet"): its release is worth a toast
    for (const p of heldPetitions) if (petitionChecks[p.id]) heldAtGate.current.add(p.id);
    for (const p of reviewPetitions) {
      const released = heldAtGate.current.delete(p.id);
      if (released) toast({ title: `PETITION FROM ${p.from.toUpperCase()} · CI GREEN`, body: p.title, tone: 'warn' });
      else if (!seen.has(p.id)) toast({ title: `PETITION FROM ${p.from.toUpperCase()}`, body: p.title, tone: 'warn' });
      seen.add(p.id);
    }
    // a petition judged while held doesn't keep a stale mark
    const pendingIds = new Set(heldPetitions.map((p) => p.id));
    for (const id of [...heldAtGate.current]) if (!pendingIds.has(id)) heldAtGate.current.delete(id);
    // ids filed and judged between polls, or held now, are remembered so they don't toast as new later
    for (const p of state.petitions) if (p.status !== 'pending') seen.add(p.id);
  }, [state, reviewPetitions, heldPetitions, petitionChecks, toast]);

  const sessionHero = useMemo(() => (state?.config.guild ?? []).find((g) => g.session), [state]);

  /**
   * Every live main session that belongs to a labor, with its sticky slot (see `stickySlots`): slot 1 is the session
   * hero himself (Prometheus), slot 2 → "Fire of Prometheus · II", 3 → "· III"… A session keeps its slot while it works on a
   * labor, and for SESSION_GRACE_MS after (between turns it isn't listed, and isn't shown working). Prometheus is never
   * idle while a Fire works: once his session stops (or ends its turn), the lowest live Fire, or a new session, becomes
   * Prometheus, and the old one keeps a reserved Fire number in case it resumes.
   * (The ref is updated here rather than in an effect so the units appear in the same render; `stickySlots` is
   * idempotent, so a repeated render gives the same slots.)
   */
  const sessionWork = useMemo(() => {
    const projects = state?.projects ?? [];
    // a session works in its own folder: that wins; the prompt only helps when the folder belongs to no labor
    // (prompts often mention other projects, e.g. "why is themis always on example-app?" asked from the ARGUS folder)
    const hits = liveSessions
      .map((s) => ({ s, p: laborForWork(s.cwd, '', projects) ?? laborForWork(undefined, s.prompt ?? '', projects) }))
      .filter((x): x is { s: LiveSession; p: NonNullable<typeof x.p> } => !!x.p);
    const slots = sessionSlots.current;
    // only sessions at work on a labor hold a slot as live; one between turns (or off every labor) keeps a number
    // reserved for SESSION_GRACE_MS, so Fires don't renumber each time a turn ends (slot 1 still goes to whoever works)
    stickySlots(slots, hits.map((h) => h.s.id), Date.now(), SESSION_GRACE_MS);
    return hits
      .filter((h) => slots.has(h.s.id))
      .map((h) => ({ ...h, slot: slots.get(h.s.id)!.n }))
      .sort((a, b) => a.slot - b.slot);
  }, [liveSessions, state]);

  const sessionNames = useMemo(() => {
    const hero = sessionHeroName(state);
    return new Map(sessionWork.map(({ s, slot }) => [s.id, slot === 1 ? hero : `Fire of ${hero} · ${roman(slot)}`]));
  }, [sessionWork, state]);

  /** The heroes a subagent run can belong to: every agent on disk except the session hero, who is the main session itself. */
  const runHeroes = useMemo(() => {
    const sessionNamesLc = new Set((state?.config.guild ?? []).filter((g) => g.session).map((g) => g.name.toLowerCase()));
    return units.agents.filter((a) => !sessionNamesLc.has(a.name.toLowerCase()));
  }, [units.agents, state]);

  /** Subagent run (live agent id) → the hero it is (an exact agentType match wins over a name in the description). */
  const runHero = useMemo(() => {
    const m = new Map<string, AgentUnit>();
    for (const l of live) {
      const h = heroForLive(l, runHeroes);
      if (h) m.set(l.id, h);
    }
    return m;
  }, [live, runHeroes]);

  /**
   * Every working run, per hero, with its sticky slot: slot 1 is the hero, 2+ a numbered echo ("hephaestus · II")
   * standing beside that run's own labor. Same rules as the sessions, keyed by live agent id.
   */
  const heroWork = useMemo(() => {
    const projects = state?.projects ?? [];
    const byHero = new Map<string, { hero: AgentUnit; runs: { l: LiveAgent; p: ReturnType<typeof laborForWork> }[] }>();
    for (const l of live) {
      if (l.status !== 'working') continue;
      const hero = runHero.get(l.id);
      if (!hero) continue;
      const e = byHero.get(hero.id) ?? { hero, runs: [] };
      e.runs.push({ l, p: laborForWork(l.cwd, l.description, projects) });
      byHero.set(hero.id, e);
    }
    const all = heroSlots.current;
    for (const id of [...all.keys()]) if (!byHero.has(id)) all.delete(id);
    const out: { hero: AgentUnit; l: LiveAgent; p: ReturnType<typeof laborForWork>; slot: number }[] = [];
    for (const [heroId, { hero, runs }] of byHero) {
      const slots = all.get(heroId) ?? new Map<string, Slot>();
      all.set(heroId, slots);
      // a run that finished is done for good: no grace, its echo's number frees at once
      stickySlots(slots, runs.filter((r) => r.p).map((r) => r.l.id), Date.now());
      for (const r of runs) if (slots.has(r.l.id)) out.push({ hero, ...r, slot: slots.get(r.l.id)!.n });
    }
    return out.sort((a, b) => a.hero.name.localeCompare(b.hero.name) || a.slot - b.slot);
  }, [live, runHero, state]);

  /**
   * Agents found on disk, plus the guild's session hero (the main Claude session itself, e.g. prometheus), plus one
   * Fire for every other live main session at work on a labor, plus one numbered echo for every other working run of a
   * hero. Fires and echoes exist only while their session or run is live.
   */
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
    const hero = sessionHeroName(state);
    const fires = sessionHero
      ? sessionWork
          .filter((w) => w.slot > 1)
          .map(({ s }) => ({
            id: fireUnitId(sessionHero.name, s.id),
            name: sessionNames.get(s.id)!,
            description: `Another live Claude session, the same ${hero} burning in a second place at once.`,
            tools: [],
            scope: 'user' as const,
            format: 'manual' as const,
          }))
      : [];
    const echoes = heroWork
      .filter((w) => w.slot > 1 && w.p)
      .map(({ hero: h, l, slot }) => ({
        id: echoUnitId(h.id, l.id),
        name: `${h.name} · ${roman(slot)}`,
        description: h.description,
        model: h.model,
        tools: h.tools,
        scope: h.scope,
        owner: h.owner,
        format: h.format,
      }));
    return [...sessionHeroes, ...fires, ...units.agents, ...echoes];
  }, [units.agents, state, sessionHero, sessionWork, sessionNames, heroWork]);

  /** Fire or echo unit id → the hero it is a copy of. */
  const copies = useMemo(() => {
    const m = new Map<string, { of: string; kind: 'fire' | 'echo' }>();
    if (sessionHero) for (const w of sessionWork) if (w.slot > 1) m.set(fireUnitId(sessionHero.name, w.s.id), { of: sessionHero.name, kind: 'fire' });
    for (const w of heroWork) if (w.slot > 1 && w.p) m.set(echoUnitId(w.hero.id, w.l.id), { of: w.hero.name, kind: 'echo' });
    return m;
  }, [sessionHero, sessionWork, heroWork]);

  /** Unit id → the run it is on: a hero's own slot-1 run (else its newest working or returned run), each echo's own run. */
  const liveByHero = useMemo(() => {
    const m = new Map<string, LiveAgent>();
    for (const l of live) {
      const hero = runHero.get(l.id);
      // the working entry wins over an older returned one for the same hero
      if (hero && (!m.has(hero.id) || (l.status === 'working' && m.get(hero.id)!.status !== 'working'))) m.set(hero.id, l);
    }
    for (const w of heroWork) m.set(w.slot === 1 ? w.hero.id : echoUnitId(w.hero.id, w.l.id), w.l);
    return m;
  }, [live, runHero, heroWork]);

  const heroOfRun = useMemo(() => new Map([...runHero].map(([runId, h]) => [runId, h.id])), [runHero]);

  const employment = useMemo(() => {
    const m = new Map<string, Employment>();
    const projects = state?.projects ?? [];
    const now = Date.now();
    // the session hero: the live session in his slot, else the newest session on a labor in the past day
    // (his Fires: each its own live session, and only while it lives)
    if (sessionHero) {
      const id = allAgents.find((a) => a.name.toLowerCase() === sessionHero.name.toLowerCase())?.id;
      for (const { s, p, slot } of sessionWork) {
        const unitId = slot === 1 ? id : fireUnitId(sessionHero.name, s.id);
        if (unitId) m.set(unitId, { projectId: p.id, state: 'working', task: s.task ?? 'Working in the session', step: s.lastAction, at: s.lastAt });
      }
      if (id && !m.has(id)) {
        const past = (telemetry?.sessions ?? [])
          .filter((s) => now - new Date(s.last).getTime() < LAST_EMPLOYED_MS)
          .map((s) => ({ s, p: laborForWork(s.cwd, '', projects) }))
          .find((x) => x.p);
        if (past) m.set(id, { projectId: past.p!.id, state: 'last', task: `${past.s.sessions} session${past.s.sessions === 1 ? '' : 's'} here`, at: past.s.last });
      }
    }
    // numbered echoes: each beside its own run's labor
    for (const { hero, l, p, slot } of heroWork) {
      if (slot > 1 && p) m.set(echoUnitId(hero.id, l.id), { projectId: p.id, state: 'working', task: l.description, step: l.lastAction, startedAt: l.startedAt, at: l.lastAt });
    }
    for (const a of runHeroes) {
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
  }, [runHeroes, allAgents, liveByHero, sessionHero, sessionWork, heroWork, telemetry, state]);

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
      state, discovered, agents: allAgents, skills: units.skills, telemetry, github, live, liveByHero, liveSessions, liveByLabor, sessionNames, copies, heroOfRun, liveByRelic, liveRelics, employment, petitionChecks, petitionChecksError, reviewPetitions, heldPetitions, online, loading,
      view, setView, openProjectId, openProject, creating, setCreating,
      refreshState, refreshDiscovered, refreshUnits, refreshGithub, rescanAll, act, theme, setTheme, toasts, toast,
    }),
    [state, discovered, units, allAgents, telemetry, github, live, liveByHero, liveSessions, liveByLabor, sessionNames, copies, heroOfRun, liveByRelic, liveRelics, employment, petitionChecks, petitionChecksError, reviewPetitions, heldPetitions, online, loading, view, setView, openProjectId, creating,
      refreshState, refreshDiscovered, refreshUnits, refreshGithub, rescanAll, act, theme, setTheme, toasts, toast],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore outside provider');
  return s;
}
