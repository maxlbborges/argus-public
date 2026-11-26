import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';

/**
 * Short task summaries for live sessions, so the board never shows a raw prompt.
 *
 * A request is summarised once by a headless Claude call (Haiku, no tools, no hooks, nothing saved to disk, so it
 * never shows up as a live session itself). Results are cached by the request's text. Lookups never wait: the first
 * poll starts the summary and returns undefined, a later poll gets it.
 */

const SYSTEM =
  'You label work in progress for a dashboard. Read the request a person gave an AI coding assistant and state the ' +
  'task being tackled in 1 or 2 clear, concise sentences (max 200 characters), in English, written as what is being ' +
  'done (e.g. "Replacing the raw prompt on the live card with a short task summary."). No preamble, no quotes, no markdown.';
const MAX_INPUT = 4000;
const MAX_OUTPUT = 240;
const TIMEOUT_MS = 60_000;
const MAX_RUNNING = 2;
/** After a failed call, wait this long before trying the same request again. */
const RETRY_MS = 5 * 60_000;
const MAX_CACHE = 500;

const done = new Map<string, string>();
const failedAt = new Map<string, number>();
const running = new Set<string>();

function keyOf(text: string): string {
  return createHash('sha1').update(text).digest('hex');
}

function run(key: string, text: string): void {
  running.add(key);
  const child = execFile(
    'claude',
    ['-p', '--model', 'haiku', '--no-session-persistence', '--tools', '', '--setting-sources', '', '--settings', '{"disableAllHooks":true}', '--system-prompt', SYSTEM],
    { timeout: TIMEOUT_MS, maxBuffer: 200_000, windowsHide: true, env: { ...process.env, PATH: `${process.env.HOME}/.local/bin:${process.env.PATH ?? ''}` } },
    (err, stdout) => {
      running.delete(key);
      const out = String(stdout ?? '').replace(/\s+/g, ' ').trim();
      if (err || !out) {
        failedAt.set(key, Date.now());
        return;
      }
      if (done.size >= MAX_CACHE) done.delete(done.keys().next().value!);
      done.set(key, out.length > MAX_OUTPUT ? `${out.slice(0, MAX_OUTPUT - 1).trimEnd()}…` : out);
    },
  );
  child.stdin?.end(text.slice(0, MAX_INPUT));
}

/** The cached summary of `text`, or undefined while it is being made (or if making it failed). */
export function taskSummary(text: string | undefined): string | undefined {
  const t = text?.trim();
  if (!t) return undefined;
  const key = keyOf(t);
  const hit = done.get(key);
  if (hit) return hit;
  if (running.has(key) || running.size >= MAX_RUNNING) return undefined;
  if (Date.now() - (failedAt.get(key) ?? 0) < RETRY_MS) return undefined;
  run(key, t);
  return undefined;
}
