import fs from 'node:fs';
import path from 'node:path';
import type { LiveAgent } from '../shared/types.ts';
import { CLAUDE_DIR } from './claude.ts';
import { readDirSafe } from './util.ts';

/**
 * Heroes at work right now.
 *
 * While Claude Code runs a subagent it keeps two files side by side:
 *   ~/.claude/projects/<encoded-cwd>/<session-id>/subagents/agent-<id>.meta.json   (agentType, description, finished)
 *   ~/.claude/projects/<encoded-cwd>/<session-id>/subagents/agent-<id>.jsonl       (its transcript, appended as it works)
 * An unfinished agent whose transcript was written recently is "working"; a finished one is "returned" for a while.
 * Read-only, local only.
 */

/** An unfinished agent that hasn't written anything for this long is treated as gone (its session was likely closed). */
const STALE_MS = 10 * 60_000;
/** How long a finished agent stays on the board as "returned". */
const RETURNED_MS = 30 * 60_000;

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

export async function readLiveAgents(): Promise<LiveAgent[]> {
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
        try {
          lastMs = (await fs.promises.stat(transcript)).mtimeMs;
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
        const [head, tail] = await Promise.all([readSlice(transcript, 'head', 4096), readSlice(transcript, 'tail', 96 * 1024)]);
        out.push({
          id: `${sess.name}/${id}`,
          agentType: String(meta.agentType ?? 'unknown'),
          description: String(meta.description ?? '').slice(0, 160),
          status,
          startedAt: firstTimestamp(head),
          lastAt: new Date(lastMs).toISOString(),
          lastAction: lastAction(tail),
        });
      }
    }
  }
  return out.sort((a, b) => (a.status === b.status ? b.lastAt.localeCompare(a.lastAt) : a.status === 'working' ? -1 : 1));
}
