import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { SessionSignal, Telemetry, UsageStat } from '../shared/types.ts';
import { CLAUDE_DIR } from './claude.ts';
import { readDirSafe } from './util.ts';

const MAX_FILES = 600;
const MAX_BYTES = 400 * 1024 * 1024; // don't chew through more than ~400MB of transcripts per refresh
const COMMAND_RE = /<command-name>\/?([\w:.-]+)<\/command-name>/g;

/** The working folder recorded on one transcript line, if any. */
function lineCwd(line: string): string | undefined {
  const m = line.match(/"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (!m) return undefined;
  try {
    return JSON.parse(`"${m[1]}"`);
  } catch {
    return m[1];
  }
}

function bump(map: Record<string, UsageStat>, key: string, at: string) {
  if (!key) return;
  const k = key.trim();
  const cur = (map[k] ??= { count: 0 });
  cur.count++;
  if (!cur.last || at > cur.last) cur.last = at;
}

/**
 * Reads Claude Code transcripts (~/.claude/projects/<encoded-cwd>/<session>.jsonl) and counts
 * subagent launches (Task/Agent tool → subagent_type) and skill invocations (Skill tool or /slash).
 * Read-only; nothing leaves the machine.
 */
export async function readTelemetry(enabled: boolean): Promise<Telemetry> {
  const result: Telemetry = { enabled, scannedFiles: 0, agents: {}, skills: {}, agentRuns: [], sessions: [], generatedAt: new Date().toISOString() };
  if (!enabled) return result;

  const projectsDir = path.join(CLAUDE_DIR, 'projects');
  const files: { file: string; mtime: number; size: number }[] = [];
  for (const d of await readDirSafe(projectsDir)) {
    if (!d.isDirectory()) continue;
    const dir = path.join(projectsDir, d.name);
    for (const f of await readDirSafe(dir)) {
      if (!f.isFile() || !f.name.endsWith('.jsonl')) continue;
      try {
        const st = await fs.promises.stat(path.join(dir, f.name));
        files.push({ file: path.join(dir, f.name), mtime: st.mtimeMs, size: st.size });
      } catch {
        /* vanished */
      }
    }
  }
  files.sort((a, b) => b.mtime - a.mtime);

  const sessions = new Map<string, SessionSignal>();
  let budget = MAX_BYTES;
  for (const f of files.slice(0, MAX_FILES)) {
    if (budget <= 0) break;
    budget -= f.size;
    result.scannedFiles++;
    const fallbackAt = new Date(f.mtime).toISOString();
    let cwd: string | undefined;
    try {
      const rl = readline.createInterface({ input: fs.createReadStream(f.file, { encoding: 'utf8' }), crlfDelay: Infinity });
      for await (const line of rl) {
        if (!cwd && line.includes('"cwd"')) {
          const m = line.match(/"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/);
          if (m) cwd = JSON.parse(`"${m[1]}"`);
        }
        const hasTool = line.includes('"tool_use"') && (line.includes('subagent_type') || line.includes('"Skill"'));
        const hasCmd = line.includes('<command-name>');
        if (!hasTool && !hasCmd) continue;
        let at = fallbackAt;
        const ts = line.match(/"timestamp"\s*:\s*"([^"]+)"/);
        if (ts) at = ts[1];
        if (hasTool) {
          try {
            const obj = JSON.parse(line);
            const content = obj?.message?.content;
            if (Array.isArray(content)) {
              for (const c of content) {
                if (c?.type !== 'tool_use') continue;
                if ((c.name === 'Task' || c.name === 'Agent') && c.input?.subagent_type) {
                  bump(result.agents, String(c.input.subagent_type), at);
                  if (result.agentRuns.length < 5000) result.agentRuns.push({ agentType: String(c.input.subagent_type), description: String(c.input.description ?? '').slice(0, 160), at, cwd: lineCwd(line) ?? cwd });
                }
                if (c.name === 'Skill' && (c.input?.skill || c.input?.command)) bump(result.skills, String(c.input.skill ?? c.input.command), at);
              }
            }
          } catch {
            /* partial line */
          }
        }
        if (hasCmd) for (const m of line.matchAll(COMMAND_RE)) bump(result.skills, m[1], at);
      }
    } catch {
      continue;
    }
    if (cwd) {
      const s = sessions.get(cwd) ?? { cwd, sessions: 0, last: fallbackAt };
      s.sessions++;
      if (fallbackAt > s.last) s.last = fallbackAt;
      sessions.set(cwd, s);
    }
  }
  result.sessions = [...sessions.values()].sort((a, b) => b.last.localeCompare(a.last));
  return result;
}
