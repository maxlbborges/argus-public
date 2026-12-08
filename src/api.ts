import type {
  AgentUnit, Config, DiscoveredProject, GithubState, LiveState, ManualUnit, Petition, PrChecks, Project, RootStatus, SkillUnit, StatePayload, SweepReport, Task, Telemetry,
} from '../shared/types.ts';

// ---------- session token (ticket #4) ----------
// Every /api call carries `Authorization: Bearer <token>`. The token comes from <meta name="argus-token"> in the built
// UI (the server injects it into index.html), or from the dev-only GET /api/bootstrap when running under Vite.

let tokenPromise: Promise<string> | null = null;

const metaToken = (doc: Document) => doc.querySelector<HTMLMetaElement>('meta[name="argus-token"]')?.content ?? '';

async function fetchToken(): Promise<string> {
  if (import.meta.env.DEV) {
    const res = await fetch('/api/bootstrap', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) throw new Error(`Could not get the ARGUS session token (${res.status})`);
    const { token } = (await res.json()) as { token?: unknown };
    if (typeof token !== 'string' || !token) throw new Error('Could not get the ARGUS session token');
    return token;
  }
  // Production: the server restarts with a new token, so re-read it from a fresh copy of the page.
  const res = await fetch('/', { cache: 'no-store', credentials: 'same-origin' });
  const token = res.ok ? metaToken(new DOMParser().parseFromString(await res.text(), 'text/html')) : '';
  if (!token) throw new Error('ARGUS restarted: reload the page');
  return token;
}

function sessionToken(fresh = false): Promise<string> {
  if (!tokenPromise || fresh) {
    const fromPage = fresh ? '' : metaToken(document);
    tokenPromise = fromPage ? Promise.resolve(fromPage) : fetchToken();
    tokenPromise.catch(() => (tokenPromise = null)); // retry on the next call
  }
  return tokenPromise;
}

async function send(method: string, url: string, body: unknown, token: string): Promise<Response> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
    cache: 'no-store',
  });
}

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res = await send(method, url, body, await sessionToken());
  // 401 = the API restarted with a new token: pick it up once and retry
  if (res.status === 401) res = await send(method, url, body, await sessionToken(true));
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
