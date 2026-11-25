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
  /** Short operation codename shown in the UI, e.g. "OP-KAGEMUSHA". */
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

export type ThemeId = 'kokuseki' | 'spectre';
export const THEMES: { id: ThemeId; name: string; jp: string; hint: string }[] = [
  { id: 'kokuseki', name: 'Kokuseki', jp: '黒石', hint: 'Black, crimson and bone' },
  { id: 'spectre', name: 'Spectre', jp: '亡霊', hint: 'Violet-blue HUD, signal yellow' },
];

export interface Config {
  operator: string;
  /** Fictional parent corporation shown in the rail and intro. */
  corpName: string;
  corpJp: string;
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
}

export interface ActivityEvent {
  id: string;
  at: string;
  kind: 'project' | 'task' | 'scan' | 'system' | 'agent' | 'skill';
  message: string;
  projectId?: string;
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
  /** Paths of discovered repos the operator chose to hide. */
  ignoredPaths: string[];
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
  sessions: SessionSignal[];
  generatedAt: string;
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
  system: SystemInfo;
}
