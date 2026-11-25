# TENSHU // 天守 — Orchestrator

A local command center for everything you're building: projects, what you're on right now, what's next — and the
Claude agents and skills you run them with. Corporate-noir UI, inspired by Arasaka from Cyberpunk 2077
(black / crimson / bone, cut corners, kanji, scanlines). The emblem is an original castle-keep mark, not the
corporation's logo.

Everything runs on your machine. The API binds to `127.0.0.1` only, and your data is a plain JSON file.

## Run it

Requirements: **Node.js 20+**. `git` on your PATH is optional but needed for commit/branch signals.

```bat
start.bat            :: Windows: double-click. Installs on first run, then opens http://localhost:5177
```

or

```bash
npm install
npm run dev          # API on :7077 + UI on :5177 (hot reload)

npm run build        # production bundle
npm start            # API + built UI together on http://localhost:7077
```

## Views

| View | 日本語 | What it shows |
| --- | --- | --- |
| **Command** | 指令 | KPI tiles, the **network topology** (you at the core, operations on the inner ring, agents/skills on the outer ring, with live packets on active links), priority directives across all projects, signal feed, git + Claude-session field signals |
| **Operations** | 作戦 | Project cards (status, priority, progress, next action, git branch, Claude sessions). Click for the dossier drawer: edit everything, manage directives. Below: **discovered repos** to track and the **GitHub uplink** |
| **Operatives** | 工作員 | Agent roster with sigils, scope, model, tools and run counts |
| **Cyberware** | 技能 | Skill modules, same treatment |
| **Ops Log** | 記録 | Full timeline of everything that happened |
| **System** | 設定 | Scan roots, extra agent/skill paths, GitHub user, toggles, host diagnostics |

`Ctrl+K` opens the command palette anywhere. Click a directive's box to cycle **TODO → ENGAGED → DONE**.

## Where the data comes from

| Source | How |
| --- | --- |
| **Manual** | Create / edit operations and directives in the UI → `data/db.json` |
| **Seed** | First run copies `data/seed.json` into `data/db.json` (your current projects are pre-loaded) |
| **Folder scan** | Every *scan root* is walked (depth 1–5) for folders with `.git`, `package.json`, `pyproject.toml`, `requirements.txt`, `Cargo.toml`, `go.mod`, `CLAUDE.md`, … Stack is inferred (react, cypress, playwright, torch, opencv, discord.js, c#…) |
| **Claude agents** | `~/.claude/agents/*.md`, `<project>/.claude/agents/`, plugin agents under `~/.claude/plugins/`, plus *extra agent paths* (Claude `.md` or Docker **cagent** `.yaml`) |
| **Claude skills** | `~/.claude/skills/*/SKILL.md`, `<project>/.claude/skills/`, plugin skills, plus *extra skill paths* |
| **Telemetry** | Reads Claude Code transcripts in `~/.claude/projects/**/*.jsonl` (newest first, capped at ~400 MB) to count subagent launches (`Task`/`Agent` → `subagent_type`), `Skill` calls and `/slash` invocations, and which folders had sessions. Read-only, nothing leaves the machine. Toggle in System |
| **GitHub** | Set your user in System for public repos, or put `GITHUB_TOKEN=` in `.env` (copy `.env.example`) for private repos |

Cowork / claude.ai skills live in the cloud, so the seed registers a few as *manual* entries — add more from the
Operatives / Cyberware views with **Manual entry**.

## Layout

```
server/          Express API (index.ts routes, scan.ts repos, claude.ts agents+skills, telemetry.ts, github.ts, db.ts)
shared/types.ts  Contracts shared by API and UI
src/             React UI — views/, components/, styles/ (theme.css tokens, effects.css, layout.css)
data/seed.json   Initial projects (db.json is created next to it and git-ignored)
```

Two color schemes ship: **Kokuseki** (black / crimson / bone) and **Spectre** (violet-blue HUD with signal-yellow
highlights). Switch with the swatches in the top bar, in System, or `Ctrl+K → theme`; the choice is saved.

Theme colors are RGB-triplet CSS variables at the top of `src/styles/theme.css` — add a new `:root[data-theme='…']` block
and register it in `THEMES` (`shared/types.ts`) to make your own.
