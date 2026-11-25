import type {
  AgentUnit, Config, DiscoveredProject, GithubState, LiveState, ManualUnit, Petition, PrChecks, Project, RootStatus, SkillUnit, StatePayload, SweepReport, Task, Telemetry,
} from '../shared/types.ts';

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      msg = (await res.json()).error ?? msg;
    } catch {
      /* not json */
    }
    throw new Error(msg);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

const q = (refresh?: boolean) => (refresh ? '?refresh=1' : '');

export const api = {
  state: () => req<StatePayload>('GET', '/api/state'),
  saveConfig: (c: Partial<Config>) => req<{ config: Config; changed: string[] }>('PUT', '/api/config', c),
  roots: () => req<RootStatus[]>('GET', '/api/roots'),
  sweep: () => req<SweepReport>('POST', '/api/sweep'),

  createProject: (p: Partial<Project>) => req<Project>('POST', '/api/projects', p),
  updateProject: (id: string, p: Partial<Project>) => req<Project>('PATCH', `/api/projects/${id}`, p),
  deleteProject: (id: string) => req<void>('DELETE', `/api/projects/${id}`),

  addTask: (pid: string, t: Partial<Task>) => req<Task>('POST', `/api/projects/${pid}/tasks`, t),
  updateTask: (pid: string, tid: string, t: Partial<Task>) => req<Task>('PATCH', `/api/projects/${pid}/tasks/${tid}`, t),
  deleteTask: (pid: string, tid: string) => req<void>('DELETE', `/api/projects/${pid}/tasks/${tid}`),

  discovered: (refresh?: boolean) => req<DiscoveredProject[]>('GET', `/api/discovered${q(refresh)}`),
  ignore: (path: string) => req<void>('POST', '/api/discovered/ignore', { path }),
  unignoreAll: () => req<void>('POST', '/api/discovered/unignore'),

  units: (refresh?: boolean, freshUsage?: boolean) =>
    req<{ agents: AgentUnit[]; skills: SkillUnit[] }>('GET', `/api/units${refresh ? '?refresh=1' : freshUsage ? '?telemetry=1' : ''}`),
  live: () => req<LiveState>('GET', '/api/live'),
  judgePetition: (id: string, p: Partial<Petition>) => req<Petition>('PATCH', `/api/petitions/${id}`, p),
  deletePetition: (id: string) => req<void>('DELETE', `/api/petitions/${id}`),
  petitionChecks: (refresh?: boolean) => req<Record<string, PrChecks[]>>('GET', `/api/petitions/checks${q(refresh)}`),
  addUnit: (kind: 'agents' | 'skills', u: Partial<ManualUnit>) => req<ManualUnit>('POST', `/api/units/${kind}`, u),
  deleteUnit: (kind: 'agents' | 'skills', id: string) => req<void>('DELETE', `/api/units/${kind}/${encodeURIComponent(id)}`),

  telemetry: (refresh?: boolean) => req<Telemetry>('GET', `/api/telemetry${q(refresh)}`),
  github: (refresh?: boolean) => req<GithubState>('GET', `/api/github${q(refresh)}`),
};
