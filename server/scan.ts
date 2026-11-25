import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type { DiscoveredProject, GitInfo } from '../shared/types.ts';
import { expandHome, isDir, mtimeIso, pool, readDirSafe } from './util.ts';

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.venv', 'venv', 'env', '__pycache__', 'dist', 'build', 'out', 'target', '.next',
  'AppData', 'Library', '.cache', '.npm', '.cargo', '.rustup', 'site-packages', 'bin', 'obj', '.idea', '.vscode',
  'Program Files', 'Program Files (x86)', 'Windows', '$RECYCLE.BIN', 'My Games',
]);

/** Files / dirs that mark "this folder is a code project". */
const MARKERS: Record<string, string> = {
  '.git': 'git',
  'package.json': 'node',
  'pyproject.toml': 'python',
  'requirements.txt': 'python',
  'setup.py': 'python',
  'Cargo.toml': 'rust',
  'go.mod': 'go',
  'pom.xml': 'java',
  'build.gradle': 'java',
  'composer.json': 'php',
  'Gemfile': 'ruby',
  'CLAUDE.md': 'claude',
  '.claude': 'claude',
};

function git(cwd: string, args: string[]): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, timeout: 4000, windowsHide: true, maxBuffer: 2_000_000 }, (err, stdout) => {
      resolve(err ? undefined : stdout.toString().trim());
    });
  });
}

async function gitInfo(dir: string): Promise<GitInfo | undefined> {
  const log = await git(dir, ['log', '-1', '--format=%cI%x1f%s']);
  if (log === undefined) return undefined;
  const [lastCommitAt, lastCommitMsg] = log.split('\x1f');
  const [branch, status, remote] = await Promise.all([
    git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']),
    git(dir, ['status', '--porcelain']),
    git(dir, ['remote', 'get-url', 'origin']),
  ]);
  return {
    branch,
    lastCommitAt: lastCommitAt || undefined,
    lastCommitMsg: lastCommitMsg || undefined,
    dirty: status ? status.split(/\r?\n/).filter(Boolean).length : 0,
    remote: remote || undefined,
  };
}

async function detectStack(dir: string, markers: string[]): Promise<string[]> {
  const stack = new Set<string>();
  for (const m of markers) {
    const s = MARKERS[m];
    if (s && s !== 'git' && s !== 'claude') stack.add(s);
  }
  if (markers.includes('package.json')) {
    try {
      const pkg = JSON.parse(await fs.promises.readFile(path.join(dir, 'package.json'), 'utf8'));
      const deps = { ...pkg.dependencies, ...pkg.devDependencies } as Record<string, string>;
      const map: Record<string, string> = {
        typescript: 'typescript', react: 'react', vue: 'vue', svelte: 'svelte', next: 'next', vite: 'vite',
        express: 'express', 'discord.js': 'discord.js', cypress: 'cypress', '@playwright/test': 'playwright',
        playwright: 'playwright', 'selenium-webdriver': 'selenium', webdriverio: 'webdriverio', appium: 'appium',
        jest: 'jest', vitest: 'vitest', electron: 'electron', '@tauri-apps/api': 'tauri',
      };
      for (const [dep, label] of Object.entries(map)) if (deps?.[dep]) stack.add(label);
    } catch {
      /* unreadable package.json */
    }
  }
  if (markers.some((m) => m === 'requirements.txt' || m === 'pyproject.toml')) {
    try {
      const f = markers.includes('requirements.txt') ? 'requirements.txt' : 'pyproject.toml';
      const txt = (await fs.promises.readFile(path.join(dir, f), 'utf8')).toLowerCase();
      for (const lib of ['torch', 'opencv', 'tensorflow', 'fastapi', 'flask', 'django', 'pytest', 'selenium', 'playwright', 'numpy']) {
        if (txt.includes(lib)) stack.add(lib === 'opencv' ? 'opencv' : lib);
      }
    } catch {
      /* ignore */
    }
  }
  const entries = await readDirSafe(dir);
  if (entries.some((e) => /\.(sln|csproj)$/i.test(e.name))) stack.add('c#');
  if (entries.some((e) => /^cypress\.config\./.test(e.name))) stack.add('cypress');
  if (entries.some((e) => /^playwright\.config\./.test(e.name))) stack.add('playwright');
  if (entries.some((e) => e.name === 'Dockerfile' || /^docker-compose/.test(e.name))) stack.add('docker');
  return [...stack];
}

async function walk(root: string, depth: number, found: Map<string, string[]>) {
  const entries = await readDirSafe(root);
  const names = new Set(entries.map((e) => e.name));
  const markers = Object.keys(MARKERS).filter((m) => names.has(m));
  if (markers.length) {
    found.set(root, markers);
    return; // don't descend into a project
  }
  if (depth <= 0) return;
  const subdirs = entries.filter((e) => e.isDirectory() && !SKIP_DIRS.has(e.name) && !e.name.startsWith('.'));
  await pool(subdirs, 8, (e) => walk(path.join(root, e.name), depth - 1, found));
}

export async function discoverProjects(roots: string[], depth: number): Promise<DiscoveredProject[]> {
  const found = new Map<string, string[]>();
  for (const r of roots) {
    const abs = path.resolve(expandHome(r));
    if (!(await isDir(abs))) continue;
    // The root itself is a container, so start at its children.
    const entries = await readDirSafe(abs);
    const subdirs = entries.filter((e) => e.isDirectory() && !SKIP_DIRS.has(e.name) && !e.name.startsWith('.'));
    await pool(subdirs, 8, (e) => walk(path.join(abs, e.name), Math.max(0, depth - 1), found));
  }
  const list = [...found.entries()];
  return pool(list, 6, async ([dir, markers]) => {
    const [stack, git, modifiedAt] = await Promise.all([
      detectStack(dir, markers),
      markers.includes('.git') ? gitInfo(dir) : Promise.resolve(undefined),
      mtimeIso(dir),
    ]);
    return {
      path: dir,
      name: path.basename(dir),
      markers,
      stack,
      git,
      modifiedAt: git?.lastCommitAt ?? modifiedAt ?? new Date(0).toISOString(),
    } satisfies DiscoveredProject;
  }).then((arr) => arr.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)));
}

/** Git info for a single path (used for tracked projects outside scan roots). */
export async function probePath(dir: string): Promise<DiscoveredProject | undefined> {
  const abs = path.resolve(expandHome(dir));
  if (!(await isDir(abs))) return undefined;
  const names = new Set((await readDirSafe(abs)).map((e) => e.name));
  const markers = Object.keys(MARKERS).filter((m) => names.has(m));
  const [stack, git, modifiedAt] = await Promise.all([
    detectStack(abs, markers),
    markers.includes('.git') ? gitInfo(abs) : Promise.resolve(undefined),
    mtimeIso(abs),
  ]);
  return { path: abs, name: path.basename(abs), markers, stack, git, modifiedAt: git?.lastCommitAt ?? modifiedAt ?? '' };
}
