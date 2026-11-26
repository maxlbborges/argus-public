import fs from 'node:fs';
import path from 'node:path';
import type { LiveAgent, LiveRelic, LiveSession, LiveState } from '../shared/types.ts';
import { CLAUDE_DIR } from './claude.ts';
import { taskSummary } from './summary.ts';
import { readDirSafe } from './util.ts';

/**
 * Heroes at work right now.
 *
 * While Claude Code runs a subagent it keeps two files side by side:
 *   ~/.claude/projects/<encoded-cwd>/<session-id>/subagents/agent-<id>.meta.json   (agentType, description, finished)
 *   ~/.claude/projects/<encoded-cwd>/<session-id>/subagents/agent-<id>.jsonl       (its transcript, appended as it works)
 * An unfinished agent whose transcript was written recently is "working"; a finished one is "returned" for a while.
 *
 * Main sessions live one level up (~/.claude/projects/<encoded-cwd>/<session-id>.jsonl): one written in the last
 * few minutes is a live session in its working folder (the last "cwd" it recorded). Skill calls and /slash commands
 * found near the end of any live transcript are relics in use.
 * Read-only, local only.
 */

/** An unfinished agent that hasn't written anything for this long is treated as gone (its session was likely closed). */
const STALE_MS = 10 * 60_000;
/** How long a finished agent stays on the board as "returned". */
const RETURNED_MS = 30 * 60_000;
/**
 * A session mid-turn whose last conversation line is older than this is treated as abandoned (closed or crashed).
 * Generous, because a long tool call (a full E2E suite) writes nothing until it finishes.
 */
const SESSION_STALE_MS = 15 * 60_000;
/** Bookkeeping lines Claude Code writes when a turn ends. */
const TURN_END = new Set(['turn_duration', 'stop_hook_summary', 'away_summary']);
/** A relic (skill / slash command) used within this window counts as in use. */
const RELIC_LIVE_MS = 10 * 60_000;
const COMMAND_RE = /<command-name>\/?([\w:.-]+)<\/command-name>/g;

async function readSlice(file: string, from: 'head' | 'tail', bytes: number): Promise<string> {
  let fh: fs.promises.FileHandle | undefined;
  try {
    fh = await fs.promises.open(file, 'r');
    const { size } = await fh.stat();
    const len = Math.min(bytes, size);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, from === 'head' ? 0 : size - len);
    return buf.toString('utf8');
  } catch {
    return '';
  } finally {
    await fh?.close();
  }
}

function describeTool(c: { name?: string; input?: Record<string, unknown> }): string {
  const name = String(c.name ?? 'tool');
  const inp = c.input ?? {};
  const raw = inp.description ?? inp.command ?? inp.file_path ?? inp.pattern ?? inp.url ?? inp.skill ?? '';
  const detail = String(raw).split('\n')[0]!.trim().slice(0, 90);
  return detail ? `${name} · ${detail}` : name;
}

/** The most recent tool call in a transcript tail, e.g. "Bash · Run the E2E suite". */
function lastAction(tail: string): string | undefined {
  const lines = tail.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line.includes('"tool_use"')) continue;
    try {
      const content = JSON.parse(line)?.message?.content;
      if (!Array.isArray(content)) continue;
      for (let j = content.length - 1; j >= 0; j--) if (content[j]?.type === 'tool_use') return describeTool(content[j]);
    } catch {
      /* the first line of a tail is usually cut in half */
    }
  }
  return undefined;
}

function firstTimestamp(head: string): string | undefined {
  return head.match(/"timestamp"\s*:\s*"([^"]+)"/)?.[1];
}

/** Skill calls and /slash commands near the end of a transcript, newer than `since`. */
export function relicsIn(tail: string, since: number, where: string): LiveRelic[] {
  const out: LiveRelic[] = [];
  for (const line of tail.split('\n')) {
    const hasSkill = line.includes('"Skill"') && line.includes('"tool_use"');
    const hasCmd = line.includes('<command-name>');
    if (!hasSkill && !hasCmd) continue;
    const at = line.match(/"timestamp"\s*:\s*"([^"]+)"/)?.[1];
    if (!at || new Date(at).getTime() < since) continue;
    if (hasSkill) {
      try {
        const content = JSON.parse(line)?.message?.content;
        if (Array.isArray(content))
          for (const c of content) if (c?.type === 'tool_use' && c.name === 'Skill' && (c.input?.skill || c.input?.command)) out.push({ name: String(c.input.skill ?? c.input.command), at, where });
      } catch {
        /* cut line */
      }
    }
    if (hasCmd) for (const m of line.matchAll(COMMAND_RE)) out.push({ name: m[1]!, at, where });
  }
  return out;
}

/** The newest thing the user typed into a session (skipping tool results and system notes), capped at 4000 chars. */
function lastPrompt(tail: string): string | undefined {
  const lines = tail.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line.includes('"type":"user"') || line.includes('"tool_result"')) continue;
    try {
      const obj = JSON.parse(line);
      if (obj?.isMeta || obj?.isSidechain) continue;
      const c = obj?.message?.content;
      const texts = typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter((x) => x?.type === 'text').map((x) => String(x.text ?? '')) : [];
      for (const t of texts) {
        const first = t.trim().split('\n')[0]!.trim();
        if (!first || first.startsWith('<') || first.startsWith('[') || /^caveat:/i.test(first)) continue;
        return t.trim().slice(0, 4000);
      }
    } catch {
      /* cut line */
    }
  }
  return undefined;
}

/**
 * Is the session mid-turn? Decided from conversation lines only: Claude Code also appends bookkeeping lines
 * (artifact ledgers, data-flow records, PR links…) to idle sessions, so the file's modified time means nothing.
 * Idle when the last assistant reply ended its turn or a turn-end marker follows it; working when the last
 * conversation line is a prompt, a tool call or a tool result.
 */
export function turnState(tail: string): { working: boolean; at?: string } {
  const lines = tail.split('\n');
  let ended = false;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line.startsWith('{')) continue;
    let obj: { type?: string; subtype?: string; timestamp?: string; isSidechain?: boolean; message?: { stop_reason?: string | null; content?: unknown } };
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (obj.type === 'system' && obj.subtype && TURN_END.has(obj.subtype)) {
      ended = true;
      continue;
    }
    if ((obj.type !== 'user' && obj.type !== 'assistant') || obj.isSidechain) continue;
    if (ended) return { working: false, at: obj.timestamp };
    if (obj.type === 'assistant') {
      const content = obj.message?.content;
      const callsTool = Array.isArray(content) && content.some((c) => (c as { type?: string })?.type === 'tool_use');
      if (!callsTool && obj.message?.stop_reason === 'end_turn') return { working: false, at: obj.timestamp };
    }
    return { working: true, at: obj.timestamp };
  }
  return { working: false };
}

function lastCwd(tail: string): string | undefined {
  const all = [...tail.matchAll(/"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/g)];
  const raw = all.pop()?.[1];
  if (!raw) return undefined;
  try {
    return JSON.parse(`"${raw}"`);
  } catch {
    return raw;
  }
}

/** A run's folder never changes: once found it is kept per transcript, so the big read below happens at most once. */
const cwdFound = new Map<string, string>();
/** Transcripts whose first MB had no cwd → their size then; only read again if a still-short file has grown. */
const cwdMissed = new Map<string, number>();
const CWD_SCAN_BYTES = 1024 * 1024;

async function runCwd(transcript: string, size: number, head: string, tail: string): Promise<string | undefined> {
  const known = cwdFound.get(transcript);
  if (known) return known;
  let cwd = lastCwd(head) ?? lastCwd(tail);
  if (!cwd) {
    const missedAt = cwdMissed.get(transcript);
    const worthAnotherLook = missedAt === undefined || (missedAt < CWD_SCAN_BYTES && size !== missedAt);
    if (!worthAnotherLook) return undefined;
    cwd = lastCwd(await readSlice(transcript, 'head', CWD_SCAN_BYTES));
    if (!cwd) {
      cwdMissed.set(transcript, size);
      return undefined;
    }
  }
  cwdFound.set(transcript, cwd);
  cwdMissed.delete(transcript);
  return cwd;
}

/** Everything at work: subagents, live sessions, relics in use. */
export async function readLive(): Promise<LiveState> {
  const now = Date.now();
  const sessions: LiveSession[] = [];
  const relics: LiveRelic[] = [];
  const projectsDir = path.join(CLAUDE_DIR, 'projects');
  for (const proj of await readDirSafe(projectsDir)) {
    if (!proj.isDirectory()) continue;
    const projDir = path.join(projectsDir, proj.name);
    for (const f of await readDirSafe(projDir)) {
      if (!f.isFile() || !f.name.endsWith('.jsonl')) continue;
      const file = path.join(projDir, f.name);
      let mtime: number;
      try {
        mtime = (await fs.promises.stat(file)).mtimeMs;
      } catch {
        continue;
      }
      if (now - mtime > Math.max(RELIC_LIVE_MS, SESSION_STALE_MS)) continue;
      const tail = await readSlice(file, 'tail', 256 * 1024);
      const cwd = lastCwd(tail);
      const turn = turnState(tail);
      if (cwd && turn.working && turn.at && now - new Date(turn.at).getTime() <= SESSION_STALE_MS) {
        // long tool output can push the last request far back; look further only when the short tail doesn't have it
        const request = lastPrompt(tail) ?? lastPrompt(await readSlice(file, 'tail', 4 * 1024 * 1024));
        const prompt = request?.split('\n')[0]!.trim().slice(0, 140);
        sessions.push({ id: f.name.replace(/\.jsonl$/, ''), cwd, lastAt: turn.at, lastAction: lastAction(tail), prompt, task: taskSummary(request) });
      }
      relics.push(...relicsIn(tail, now - RELIC_LIVE_MS, cwd ?? ''));
    }
  }
  const agents = await readLiveAgents(relics, now - RELIC_LIVE_MS);
  // newest use of each relic only
  const byName = new Map<string, LiveRelic>();
  for (const r of relics) if (!byName.has(r.name) || r.at > byName.get(r.name)!.at) byName.set(r.name, r);
  return { agents, sessions: sessions.sort((a, b) => b.lastAt.localeCompare(a.lastAt)), relics: [...byName.values()] };
}

/** `relics`/`since`: also collect relics used inside working subagents. */
export async function readLiveAgents(relics: LiveRelic[] = [], since = 0): Promise<LiveAgent[]> {
  const now = Date.now();
  const out: LiveAgent[] = [];
  const projectsDir = path.join(CLAUDE_DIR, 'projects');
  for (const proj of await readDirSafe(projectsDir)) {
    if (!proj.isDirectory()) continue;
    const projDir = path.join(projectsDir, proj.name);
    for (const sess of await readDirSafe(projDir)) {
      if (!sess.isDirectory()) continue;
      const subDir = path.join(projDir, sess.name, 'subagents');
      for (const f of await readDirSafe(subDir)) {
        if (!f.isFile() || !f.name.endsWith('.meta.json')) continue;
        const id = f.name.slice(0, -'.meta.json'.length);
        const transcript = path.join(subDir, `${id}.jsonl`);
        let lastMs: number;
        let size: number;
        try {
          ({ mtimeMs: lastMs, size } = await fs.promises.stat(transcript));
        } catch {
          continue;
        }
        let meta: { agentType?: string; description?: string; finished?: boolean };
        try {
          meta = JSON.parse(await fs.promises.readFile(path.join(subDir, f.name), 'utf8'));
        } catch {
          continue;
        }
        const age = now - lastMs;
        const status = meta.finished ? 'returned' : 'working';
        if (status === 'working' && age > STALE_MS) continue;
        if (status === 'returned' && age > RETURNED_MS) continue;
        // the first line holds the whole task prompt and its "cwd" comes after it, so a few KB is often not enough
        const [head, tail] = await Promise.all([readSlice(transcript, 'head', 64 * 1024), readSlice(transcript, 'tail', 96 * 1024)]);
        const cwd = await runCwd(transcript, size, head, tail);
        if (status === 'working') relics.push(...relicsIn(tail, since, String(meta.agentType ?? '')));
        out.push({
          id: `${sess.name}/${id}`,
          agentType: String(meta.agentType ?? 'unknown'),
          description: String(meta.description ?? '').slice(0, 160),
          status,
          startedAt: firstTimestamp(head),
          lastAt: new Date(lastMs).toISOString(),
          lastAction: lastAction(tail),
          cwd,
        });
      }
    }
  }
  return out.sort((a, b) => (a.status === b.status ? b.lastAt.localeCompare(a.lastAt) : a.status === 'working' ? -1 : 1));
}
