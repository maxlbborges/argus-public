import type { GithubRepo, GithubState } from '../shared/types.ts';

/**
 * GitHub link (shown as the Messenger, after Hermes). With GITHUB_TOKEN (in .env) we list your own repos incl. private ones;
 * with only a username we fall back to public repos (60 req/h unauthenticated limit).
 */
export async function fetchGithub(user: string): Promise<GithubState> {
  const token = process.env.GITHUB_TOKEN?.trim();
  const login = user.trim() || process.env.GITHUB_USER?.trim() || '';
  if (!token && !login) return { configured: false, authenticated: false, repos: [] };

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'argus-orchestrator',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const url = token
    ? 'https://api.github.com/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator'
    : `https://api.github.com/users/${encodeURIComponent(login)}/repos?per_page=100&sort=pushed`;

  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      const msg = res.status === 401 ? 'Token rejected (401)' : res.status === 403 ? 'Rate limited or forbidden (403)' : `HTTP ${res.status}`;
      return { configured: true, user: login, authenticated: !!token, repos: [], error: msg };
    }
    const raw = (await res.json()) as any[];
    const repos: GithubRepo[] = raw.map((r) => ({
      fullName: r.full_name,
      name: r.name,
      description: r.description,
      url: r.html_url,
      language: r.language,
      stars: r.stargazers_count,
      openIssues: r.open_issues_count,
      pushedAt: r.pushed_at,
      private: r.private,
      archived: r.archived,
    }));
    return { configured: true, user: login || raw[0]?.owner?.login, authenticated: !!token, repos, fetchedAt: new Date().toISOString() };
  } catch (err) {
    return { configured: true, user: login, authenticated: !!token, repos: [], error: (err as Error).message };
  }
}
