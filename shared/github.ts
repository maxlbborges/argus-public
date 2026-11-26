/**
 * GitHub pull request links, shared by the UI (which petitions are held) and the server (which grants are gated),
 * so both always agree on what counts as a PR. Tolerant of http/https, an optional "www.", any letter case, and a
 * trailing path, query or fragment (…/pull/12/files, ?w=1, #discussion…).
 */
const PR_LINK = /^https?:\/\/(?:www\.)?github\.com\/([^/\s?#]+)\/([^/\s?#]+)\/pull\/(\d+)(?=$|[/?#])/i;

/** The canonical `https://github.com/<owner>/<repo>/pull/<n>` for a PR link, or undefined when it isn't one. */
export function canonicalPrUrl(url: string): string | undefined {
  const m = PR_LINK.exec(url.trim());
  return m ? `https://github.com/${m[1]}/${m[2]}/pull/${m[3]}` : undefined;
}

export const isPrUrl = (url: string): boolean => canonicalPrUrl(url) !== undefined;

/** The distinct PRs (canonical URLs) a list of links points at, with the label of the first link to each. */
export function prLinks(links: { label: string; url: string }[]): { label: string; url: string }[] {
  const seen = new Map<string, string>();
  for (const l of links) {
    const url = canonicalPrUrl(l.url);
    if (url && !seen.has(url)) seen.set(url, l.label);
  }
  return [...seen].map(([url, label]) => ({ url, label }));
}
