import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { AgentUnit, SkillUnit, UnitScope } from '../shared/types.ts';
import { HOME, expandHome, isDir, mtimeIso, readDirSafe } from './util.ts';

export const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR ? expandHome(process.env.CLAUDE_CONFIG_DIR) : path.join(HOME, '.claude');

type Fm = Record<string, unknown>;

/** Parse a markdown file's YAML frontmatter; tolerant of the loose YAML people write by hand. */
export function parseFrontmatter(text: string): { data: Fm; body: string } {
  const m = text.replace(/^﻿/, '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { data: {}, body: text };
  const [, head, body] = m;
  try {
    const data = YAML.parse(head);
    if (data && typeof data === 'object') return { data: data as Fm, body };
  } catch {
    /* fall through to line parser */
  }
  const data: Fm = {};
  for (const line of head.split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (kv) data[kv[1]] = kv[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return { data, body };
}

function str(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v == null) return '';
  return String(v);
}

function list(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(str).filter(Boolean);
  if (typeof v === 'string') return v.split(',').map((s) => s.trim()).filter(Boolean);
  return [];
}

function firstLine(body: string): string {
  const line = body.split(/\r?\n/).map((l) => l.replace(/^#+\s*/, '').trim()).find((l) => l.length > 0);
  return line ?? '';
}

function clean(desc: string): string {
  // Agent descriptions often embed <example> blocks and escaped newlines; keep the first sentence-ish part.
  return desc.replace(/\\n/g, ' ').replace(/<example>[\s\S]*$/i, '').replace(/\s+/g, ' ').trim().slice(0, 400);
}

const idOf = (scope: UnitScope, owner: string | undefined, name: string) => `${scope}:${owner ?? '-'}:${name}`.toLowerCase();

// ---------- agents ----------

async function readClaudeAgent(file: string, scope: UnitScope, owner?: string): Promise<AgentUnit | undefined> {
  try {
    const text = await fs.promises.readFile(file, 'utf8');
    const { data, body } = parseFrontmatter(text);
    const name = str(data.name) || path.basename(file, path.extname(file));
    return {
      id: idOf(scope, owner, name),
      name,
      description: clean(str(data.description) || firstLine(body)),
      model: str(data.model) || undefined,
      tools: list(data.tools),
      scope,
      owner,
      format: 'claude',
      file,
      modifiedAt: await mtimeIso(file),
    };
  } catch {
    return undefined;
  }
}

/** cagent (Docker) YAML: `agents: { root: { model, description, instruction, toolsets: [...] } }` */
async function readCagent(file: string, scope: UnitScope, owner?: string): Promise<AgentUnit[]> {
  try {
    const doc = YAML.parse(await fs.promises.readFile(file, 'utf8')) as Record<string, any>;
    if (!doc || typeof doc.agents !== 'object') return [];
    const modifiedAt = await mtimeIso(file);
    const base = path.basename(file, path.extname(file));
    return Object.entries(doc.agents as Record<string, any>).map(([key, a]) => {
      const name = key === 'root' ? base : `${base}/${key}`;
      const tools = Array.isArray(a?.toolsets) ? a.toolsets.map((t: any) => str(t?.type ?? t?.ref ?? t)).filter(Boolean) : [];
      if (Array.isArray(a?.sub_agents)) tools.push(...a.sub_agents.map((s: unknown) => `→${str(s)}`));
      return {
        id: idOf(scope, owner, name),
        name,
        description: clean(str(a?.description) || str(a?.instruction)),
        model: str(a?.model) || undefined,
        tools,
        scope,
        owner,
        format: 'cagent' as const,
        file,
        modifiedAt,
      };
    });
  } catch {
    return [];
  }
}

async function agentsIn(dir: string, scope: UnitScope, owner?: string, depth = 2): Promise<AgentUnit[]> {
  const out: AgentUnit[] = [];
  for (const e of await readDirSafe(dir)) {
    const full = path.join(dir, e.name);
    if (e.isDirectory() && depth > 0 && !e.name.startsWith('.')) out.push(...(await agentsIn(full, scope, owner, depth - 1)));
    else if (e.isFile() && /\.md$/i.test(e.name) && !/^readme\.md$/i.test(e.name)) {
      const a = await readClaudeAgent(full, scope, owner);
      if (a) out.push(a);
    } else if (e.isFile() && /\.ya?ml$/i.test(e.name)) out.push(...(await readCagent(full, scope, owner)));
  }
  return out;
}

// ---------- skills ----------

async function countFiles(dir: string, depth = 3): Promise<number> {
  let n = 0;
  for (const e of await readDirSafe(dir)) {
    if (e.isFile()) n++;
    else if (e.isDirectory() && depth > 0) n += await countFiles(path.join(dir, e.name), depth - 1);
  }
  return n;
}

async function readSkill(dir: string, scope: UnitScope, owner?: string): Promise<SkillUnit | undefined> {
  const file = path.join(dir, 'SKILL.md');
  try {
    const text = await fs.promises.readFile(file, 'utf8');
    const { data, body } = parseFrontmatter(text);
    const name = str(data.name) || path.basename(dir);
    return {
      id: idOf(scope, owner, name),
      name,
      description: clean(str(data.description) || firstLine(body)),
      scope,
      owner,
      file,
      files: await countFiles(dir),
      modifiedAt: await mtimeIso(file),
    };
  } catch {
    return undefined;
  }
}

async function skillsIn(dir: string, scope: UnitScope, owner?: string): Promise<SkillUnit[]> {
  const out: SkillUnit[] = [];
  for (const e of await readDirSafe(dir)) {
    if (!e.isDirectory()) continue;
    const s = await readSkill(path.join(dir, e.name), scope, owner);
    if (s) out.push(s);
  }
  return out;
}

// ---------- plugins ----------

async function pluginName(dir: string, stopAt: string): Promise<string> {
  let cur = dir;
  while (cur.length >= stopAt.length) {
    const manifest = path.join(cur, '.claude-plugin', 'plugin.json');
    try {
      const j = JSON.parse(await fs.promises.readFile(manifest, 'utf8'));
      if (j?.name) return String(j.name);
    } catch {
      /* keep climbing */
    }
    const up = path.dirname(cur);
    if (up === cur) break;
    cur = up;
  }
  return path.basename(path.dirname(dir));
}

async function walkPlugins(dir: string, root: string, depth: number, agents: AgentUnit[], skills: SkillUnit[]) {
  if (depth < 0) return;
  for (const e of await readDirSafe(dir)) {
    if (!e.isDirectory() || e.name === 'node_modules' || e.name === '.git') continue;
    const full = path.join(dir, e.name);
    if (e.name === 'skills') {
      const owner = await pluginName(dir, root);
      skills.push(...(await skillsIn(full, 'plugin', owner)));
    } else if (e.name === 'agents') {
      const owner = await pluginName(dir, root);
      agents.push(...(await agentsIn(full, 'plugin', owner, 1)));
    } else {
      await walkPlugins(full, root, depth - 1, agents, skills);
    }
  }
}

/** Keep the most recently modified copy when plugin caches hold multiple versions. */
function dedupe<T extends { id: string; modifiedAt?: string }>(items: T[]): T[] {
  const m = new Map<string, T>();
  for (const it of items) {
    const prev = m.get(it.id);
    if (!prev || (it.modifiedAt ?? '') > (prev.modifiedAt ?? '')) m.set(it.id, it);
  }
  return [...m.values()];
}

export interface UnitScanInput {
  projectDirs: { path: string; name: string }[];
  extraAgentPaths: string[];
  extraSkillPaths: string[];
}

export async function scanUnits(input: UnitScanInput): Promise<{ agents: AgentUnit[]; skills: SkillUnit[] }> {
  const agents: AgentUnit[] = [];
  const skills: SkillUnit[] = [];

  agents.push(...(await agentsIn(path.join(CLAUDE_DIR, 'agents'), 'user')));
  skills.push(...(await skillsIn(path.join(CLAUDE_DIR, 'skills'), 'user')));

  const pluginsDir = path.join(CLAUDE_DIR, 'plugins');
  if (await isDir(pluginsDir)) await walkPlugins(pluginsDir, pluginsDir, 7, agents, skills);

  for (const p of input.projectDirs) {
    agents.push(...(await agentsIn(path.join(p.path, '.claude', 'agents'), 'project', p.name)));
    skills.push(...(await skillsIn(path.join(p.path, '.claude', 'skills'), 'project', p.name)));
  }

  for (const raw of input.extraAgentPaths) {
    const dir = path.resolve(expandHome(raw));
    agents.push(...(await agentsIn(dir, 'extra', path.basename(dir))));
  }
  for (const raw of input.extraSkillPaths) {
    const dir = path.resolve(expandHome(raw));
    // Allow pointing at a single skill folder or at a folder of skills.
    const single = await readSkill(dir, 'extra', path.basename(path.dirname(dir)));
    if (single) skills.push(single);
    else skills.push(...(await skillsIn(dir, 'extra', path.basename(dir))));
  }

  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  return { agents: dedupe(agents).sort(byName), skills: dedupe(skills).sort(byName) };
}
