import fs from 'node:fs';
import { execFile } from 'node:child_process';
import type { PrChecks } from '../shared/types.ts';
import { canonicalPrUrl } from '../shared/github.ts';

/**
 * CI status of a GitHub pull request, read with the GitHub CLI (`gh pr checks`), which uses the user's own login.
 * ARGUS refuses to grant a petition about a PR until its checks pass: an approval here never replaces CI.
 */


function ghBinary(): string | undefined {
  for (const p of ['/opt/homebrew/bin/gh', '/usr/local/bin/gh', '/usr/bin/gh']) if (fs.existsSync(p)) return p;
  return process.env.PATH?.split(':').map((d) => `${d}/gh`).find((p) => fs.existsSync(p));
}

interface GhCheck {
  name: string;
  state: string;
  bucket: string; // pass | fail | pending | skipping | cancel
  link?: string;
}

function run(url: string): Promise<PrChecks> {
  const gh = ghBinary();
  if (!gh) return Promise.resolve({ url, state: 'unknown', checks: [], error: 'GitHub CLI (gh) not found' });
  return new Promise((resolve) => {
    execFile(gh, ['pr', 'checks', url, '--json', 'name,state,bucket,link'], { timeout: 15_000, maxBuffer: 2_000_000 }, (err, stdout, stderr) => {
      const out = stdout?.toString() ?? '';
      // `gh pr checks` exits non-zero when checks fail or are pending, but still prints the JSON.
      let list: GhCheck[] | undefined;
      try {
        list = JSON.parse(out);
      } catch {
        /* not JSON */
      }
      if (!list) {
        const msg = (stderr?.toString() || err?.message || '').trim();
        if (/no checks reported/i.test(msg)) return resolve({ url, state: 'none', checks: [] });
        return resolve({ url, state: 'unknown', checks: [], error: msg.split('\n')[0]?.slice(0, 200) || 'could not read checks' });
      }
      const checks = list.map((c) => ({ name: c.name, bucket: c.bucket, link: c.link }));
      const buckets = new Set(checks.map((c) => c.bucket));
      const state: PrChecks['state'] = !checks.length
        ? 'none'
        : buckets.has('fail') || buckets.has('cancel')
          ? 'fail'
          : buckets.has('pending')
            ? 'pending'
            : 'pass';
      resolve({ url, state, checks });
    });
  });
}

const cache = new Map<string, { at: number; value: Promise<PrChecks>; state?: PrChecks['state'] }>();

/** How long a reading stays good: 60s, but only 25s while checks are still running, so the UI's 30s poll sees them move. */
const ttl = (state: PrChecks['state'] | undefined) => (state === 'pending' ? 25_000 : 60_000);

/** Checks for one PR; cached (see `ttl`) unless `fresh`. Any form of a PR link is read as its canonical URL. */
export function prChecks(link: string, fresh = false): Promise<PrChecks> {
  const url = canonicalPrUrl(link);
  if (!url) return Promise.resolve({ url: link, state: 'unknown', checks: [], error: 'not a GitHub pull request link' });
  const hit = cache.get(url);
  if (!fresh && hit && Date.now() - hit.at < ttl(hit.state)) return hit.value;
  const value = run(url);
  const entry: { at: number; value: Promise<PrChecks>; state?: PrChecks['state'] } = { at: Date.now(), value };
  void value.then((v) => (entry.state = v.state));
  cache.set(url, entry);
  return value;
}
