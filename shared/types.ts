// Shared contracts between the local API (server/) and the UI (src/).

export type ProjectStatus = 'active' | 'queued' | 'paused' | 'done';
export type Priority = 'p0' | 'p1' | 'p2' | 'p3';
export type TaskStatus = 'todo' | 'doing' | 'done';
export type Source = 'manual' | 'seed' | 'scan' | 'github';

export interface Task {
  id: string;
  title: string;
  status: TaskStatus;
  priority: Priority;
  createdAt: string;
  doneAt?: string;
}

export interface Project {
  id: string;
  name: string;
  /** Short codename shown in the UI, e.g. "ODYSSEIA". */
  codename: string;
  description: string;
  status: ProjectStatus;
  priority: Priority;
  tags: string[];
  /** Absolute local path, if the project lives on disk. */
  path?: string;
  /** "owner/repo" on GitHub. */
  repo?: string;
  /** Free-form next action — what to do when you next sit down with it. */
  nextAction?: string;
  tasks: Task[];
  source: Source;
  createdAt: string;
  updatedAt: string;
}

export type ThemeId = 'melas' | 'aegean' | 'gaia';
export const THEME_IDS: ThemeId[] = ['melas', 'aegean', 'gaia'];
export const DEFAULT_THEME: ThemeId = 'melas';
export const THEMES: { id: ThemeId; name: string; gr: string; hint: string }[] = [
  { id: 'melas', name: 'Melas', gr: 'μέλας', hint: 'Black-figure pottery: terracotta, black and ochre' },
  { id: 'aegean', name: 'Aegean', gr: 'Αἰγαῖον', hint: 'Deep sea blue with gold leaf' },
  { id: 'gaia', name: 'Gaia', gr: 'Γαῖα', hint: 'Moss on old stone, bark and loam' },
];

export interface Config {
  /** Your name, shown as the Archon at the centre of the Agora. */
  operator: string;
  /** The realm this install belongs to, shown in the rail and intro ("A TERRA WORK"). */
  realm: string;
  /** The realm's name in Greek letters. */
  realmGr: string;
  /** UI color scheme. */
  theme: ThemeId;
  /** Directories to scan (depth-limited) for git repos / code projects. "~" is expanded. */
  scanRoots: string[];
  scanDepth: number;
  /** Extra directories holding agent definitions (Claude .md or cagent .yaml). */
  extraAgentPaths: string[];
  /** Extra directories holding skills (folders with SKILL.md). */
  extraSkillPaths: string[];
  githubUser: string;
  /** Read Claude Code session transcripts to count agent / skill usage. */
  telemetry: boolean;
  bootSequence: boolean;
  /**
   * Your guild: the heroes who serve every labor, and the function each one fills.
   * They live in ~/.claude/agents; ARGUS places each under the labor it is employed on.
   */
  guild: GuildHero[];
  /**
   * Petition me only when CI is green: a pending petition about a pull request whose checks aren't all passing waits
   * "held at the gate" instead of asking for review, and enters the queue when they turn green. Grant stays gated either way.
   */
  petitionGreenOnly: boolean;
}

export interface GuildHero {
  /** Agent name, e.g. "themis". */
  name: string;
  /** Its function, e.g. "Tests". */
  role: string;
  /** A session hero is the main Claude session itself (no agent file): it is employed wherever a session works. */
  session?: boolean;
}

export interface ActivityEvent {
  id: string;
  at: string;
  kind: 'project' | 'task' | 'scan' | 'system' | 'agent' | 'skill' | 'petition';
  message: string;
  projectId?: string;
}

/**
 * A petition to the Archon: something Claude or a hero needs you to look at or approve
 * (review these PRs, may I apply this migration to the hosted project, …).
 */
export interface Petition {
  id: string;
  /** review: "please look at this"; approval: "may I do this?"; tidings: "for your information". */
  kind: 'review' | 'approval' | 'tidings';
  title: string;
  body?: string;
  /** Who is asking, e.g. "Claude" or "atlas". */
  from: string;
  /** The labor it concerns (project id), when it could be matched. */
  projectId?: string;
  links: { label: string; url: string }[];
  status: 'pending' | 'granted' | 'denied';
  createdAt: string;
  decidedAt?: string;
  /** Your answer, if you wrote one. */
  note?: string;
}

/** CI status of one pull request linked from a petition. */
export interface PrChecks {
  url: string;
  /** pass: every check green · fail · pending · none: the PR has no CI checks · unknown: couldn't read them */
  state: 'pass' | 'fail' | 'pending' | 'none' | 'unknown';
  checks: { name: string; bucket: string; link?: string }[];
  error?: string;
}

export interface ManualUnit {
  id: string;
  name: string;
  description: string;
  /** Where it lives, e.g. "Cowork", "claude.ai", "Cursor". */
  origin: string;
  createdAt: string;
}

export interface DbShape {
  version: 1;
  config: Config;
  projects: Project[];
  activity: ActivityEvent[];
  manualAgents: ManualUnit[];
  manualSkills: ManualUnit[];
  /** Paths of discovered repos the Archon chose to hide. */
  ignoredPaths: string[];
  petitions: Petition[];
}

export interface GitInfo {
  branch?: string;
  lastCommitAt?: string;
  lastCommitMsg?: string;
  dirty?: number;
  remote?: string;
}

export interface DiscoveredProject {
  path: string;
  name: string;
  markers: string[];
  stack: string[];
  git?: GitInfo;
  modifiedAt: string;
  trackedBy?: string;
}

export type UnitScope = 'user' | 'project' | 'plugin' | 'extra' | 'manual';

export interface AgentUnit {
  id: string;
  name: string;
  description: string;
  model?: string;
  tools: string[];
  scope: UnitScope;
  /** Project name for project-scoped units, plugin name for plugin units. */
  owner?: string;
  format: 'claude' | 'cagent' | 'manual';
  file?: string;
  modifiedAt?: string;
  usage?: UsageStat;
  /** The task description of its most recent run, e.g. "Themis checks Example App lint, types, unit tests". */
  lastTask?: { description: string; at: string; cwd?: string };
}

export interface SkillUnit {
  id: string;
  name: string;
  description: string;
  scope: UnitScope;
  owner?: string;
  file?: string;
  files: number;
  modifiedAt?: string;
  usage?: UsageStat;
}

export interface UsageStat {
  count: number;
  last?: string;
}

export interface SessionSignal {
  cwd: string;
  sessions: number;
  last: string;
}

export interface Telemetry {
  enabled: boolean;
  scannedFiles: number;
  agents: Record<string, UsageStat>;
  skills: Record<string, UsageStat>;
  /** Every subagent launch seen, newest last: lets a generic launch ("general-purpose") whose description names a hero count for that hero. */
  agentRuns: { agentType: string; description: string; at: string; cwd?: string }[];
  sessions: SessionSignal[];
  generatedAt: string;
}

/** A Claude Code subagent at work right now (or just finished), read from ~/.claude/projects/<cwd>/<session>/subagents. */
export interface LiveAgent {
  /** "<session-id>/agent-<id>" */
  id: string;
  /** subagent_type it was launched with, e.g. "themis" or "general-purpose". */
  agentType: string;
  /** The short task description it was given. */
  description: string;
  status: 'working' | 'returned';
  startedAt?: string;
  /** When its transcript was last written. */
  lastAt: string;
  /** Its most recent tool call, e.g. "Bash · Run the E2E suite". */
  lastAction?: string;
  /** The folder the session that launched it was working in. */
  cwd?: string;
}

/** A Claude Code session written to in the last few minutes, and the folder it works in. */
export interface LiveSession {
  id: string;
  cwd: string;
  lastAt: string;
  lastAction?: string;
  /** First line of the latest request typed into the session. Used to match it to a labor; never shown. */
  prompt?: string;
  /** That request summarised in 1–2 sentences: what is shown. Missing while the summary is being made. */
  task?: string;
}

/** A skill or /slash command used in the last few minutes. `where`: the session folder, or the hero that used it. */
export interface LiveRelic {
  name: string;
  at: string;
  where: string;
}

export interface LiveState {
  agents: LiveAgent[];
  sessions: LiveSession[];
  relics: LiveRelic[];
  /** Changes whenever a petition is filed or judged, so the UI knows to reload. */
  petitionsStamp?: string;
}

export interface GithubRepo {
  fullName: string;
  name: string;
  description: string | null;
  url: string;
  language: string | null;
  stars: number;
  openIssues: number;
  pushedAt: string;
  private: boolean;
  archived: boolean;
  trackedBy?: string;
}

export interface GithubState {
  configured: boolean;
  user?: string;
  authenticated: boolean;
  repos: GithubRepo[];
  error?: string;
  fetchedAt?: string;
}

export interface SystemInfo {
  hostname: string;
  platform: string;
  home: string;
  node: string;
  uptimeSec: number;
  claudeDir: string;
  claudeDirFound: boolean;
  dataFile: string;
}

export interface RootStatus {
  root: string;
  path: string;
  exists: boolean;
  found: number;
}

export interface SweepReport {
  ms: number;
  roots: RootStatus[];
  discovered: number;
  agents: number;
  skills: number;
  transcripts: number;
  github: string;
  claudeDirFound: boolean;
}

export interface StatePayload {
  config: Config;
  projects: Project[];
  activity: ActivityEvent[];
  manualAgents: ManualUnit[];
  manualSkills: ManualUnit[];
  ignoredPaths: string[];
  petitions: Petition[];
  system: SystemInfo;
}
