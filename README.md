# ARGUS // ΑΡΓΟΣ — Orchestrator

A local watchtower for everything you're building: your projects, what you're on right now, what comes next, and
the Claude agents and skills you build them with. Named after **Argus Panoptes**, the hundred-eyed giant of Greek myth
who never slept. The UI is classical Greek: black-figure pottery colors, inscription capitals, Greek-key borders and
polytonic Greek glosses. The emblem (an eye inside a ring of smaller eyes) is an original drawing.

*A TERRA work.*

Everything runs on your machine. The API binds to `127.0.0.1` only, and your data is a plain JSON file.

## Why this repo exists

ARGUS is a real tool, and it is also a worked example of agentic AI software development: one developer directing a
team of Claude Code agents, with the developer deciding scope and merging every PR. What you can check here:

- **Specialised agents with narrow roles.** A lead session plans and reviews; separate agents write code, write
  tests, run infrastructure and attack-test security. Every non-merge commit (33 of the first 37) carries a Claude co-author
  trailer, and every merge was made by the developer. See [roles](docs/agentic-workflow.md#roles).
- **Tests before code, and the code may not change them.** Failing tests are committed on their own first, and the
  implementation leaves the test files untouched:
  [red tests](https://github.com/maxlbborges/argus-public/commit/ef715e438149ee24fe6b81577d76f4c920c1c06d), then
  [implementation](https://github.com/maxlbborges/argus-public/commit/b101d04c9e39cae56eac45079b13389775604cae).
- **Independent verification.** An agent that wrote neither the tests nor the code judges the result. See
  [rules, and why they exist](docs/agentic-workflow.md#rules-and-why-they-exist).
- **Security review that found a real bug.** Attack-testing the API hardening showed a second instance could delete
  the running one's token file. It was fixed with a
  [regression test first](https://github.com/maxlbborges/argus-public/commit/b5ab4aad2b33373e4b9422f5ca33353bc61e67d7),
  then the [fix](https://github.com/maxlbborges/argus-public/commit/1d80bdece453ef34af96af10913dd4fa1c90d4da).
  See the [walkthroughs](docs/agentic-workflow.md#walkthroughs).
- **Small PRs and honest CI.** One ticket per branch and PR. CI runs typecheck and the production build; the 88
  tests run locally with `npm test`. See [testing and CI today](docs/agentic-workflow.md#testing-and-ci-today) and
  [what I'd improve next](docs/agentic-workflow.md#what-id-improve-next).
- **The agent definitions themselves**, as they ran: [docs/agents/](docs/agents/).

## Run it

Requirements: **Node.js 20+**. `git` on your PATH is optional but needed for commit/branch omens.

```bash
./start.command      # macOS: double-click in Finder. Installs on first run, then serves http://localhost:5177
```

```bat
start.bat            :: Windows: double-click. Same thing.
```

or

```bash
npm install
npm run dev          # API on :7077 + UI on :5177 (hot reload)

npm run build        # production bundle
npm start            # API + built UI together on http://localhost:7077
npm test             # unit tests (node:test via tsx, src/**/*.test.ts)
```

## Views

| View | Ἑλληνικά | What it shows |
| --- | --- | --- |
| **Agora** | ἀγορά | Tallies, the **map of the world** (you at the omphalos, labors on the inner ring, each labor's own heroes on the outer ring; shared heroes and relics appear with **Show shared**), trials at hand across all labors, **Companies** (your guild with each hero's function and whereabouts, then each labor with the heroes employed on it), tidings, and git + Claude-session omens |
| **Labors** | ἆθλοι | Project cards (status, priority, progress, next action, git branch, Claude sessions). Click one to unroll its scroll: edit everything, manage its trials. Below: **unclaimed lands** (repos found on disk) and **Hermes** (GitHub) |
| **Heroes** | ἥρωες | Your agents, each with a seal, scope, model, tools and how often they were summoned |
| **Relics** | κειμήλια | Your skills, same treatment |
| **Chronicle** | χρονικά | Full timeline of everything that happened |
| **Forge** | χαλκεῖον | Scan roots, extra hero/relic paths, GitHub user, toggles, the hearth (host diagnostics) |

`Ctrl+K` (or `⌘K`) asks the oracle, a command palette that works anywhere. Click a trial's box to cycle
**AHEAD → TAKEN UP → WON**.

### The vocabulary

| ARGUS says | It means |
| --- | --- |
| Labor | Project |
| Trial | Task |
| Hero | Claude agent |
| Guild | Your heroes who serve every labor, each with a function: prometheus = Lead (the main Claude session itself, a *session hero* with no agent file; analyses and orchestrates, delegating code to hephaestus and infra to atlas), themis = Tests, hephaestus = Forge, atlas = Infrastructure (agents in `~/.claude/agents/`). Edit it in the Forge |
| Company | The heroes employed on one labor: working on it now or back from it within 30 minutes (plus any agents in the labor's own `.claude/agents/`) |
| Relic | Claude skill |
| Archon | You (the `operator` setting) |
| Realm | Who "presents" the app in the intro, `TERRA` by default |
| Claim / unclaimed | Track / not-yet-tracked repo |
| Omen | A git commit or Claude-session signal |
| Survey | A full rescan of every source |
| Summoned | Used in the last 7 days |

## Petitions to Terra

When Claude or a hero needs something from you (a review, or leave to do something risky), it files a **petition**.
Pending petitions sit at the top of the Agora, with a pill in the top bar and a toast when one arrives. You answer
each one (**Grant / Deny**, **Reviewed / Set aside**, or **Seen**), optionally with a note, and it goes into the
Chronicle.

Filing one is a single request to the local API:

```bash
curl -s -X POST http://127.0.0.1:7077/api/petitions \
  -H "Authorization: Bearer $(cat ~/.argus/token-7077)" \
  -H 'Content-Type: application/json' -d '{
  "kind": "review",
  "from": "atlas",
  "labor": "~/Projects/my-app",
  "title": "May I apply the new migration to the hosted project?",
  "body": "What will change and how to undo it.",
  "links": [{ "label": "PR #3", "url": "https://github.com/you/repo/pull/3" }]
}'
```

**An approval here never replaces CI.** When a petition links a GitHub pull request, ARGUS reads its checks with the
GitHub CLI (`gh pr checks`, using your own `gh` login) and shows them on the card. Grant / Reviewed stays closed until
every check passes, and the server refuses it too: failing, still-running, unreadable or missing checks all block it.
GitHub branch protection would enforce this on GitHub itself, but it needs GitHub Pro or a public repo.

The API needs the session token on every call (see [Security](#security)); `~/.argus/token-7077` holds the current one
while ARGUS runs on port 7077.

`kind` is `review` (please look), `approval` (may I?) or `tidings` (for your information). `labor` can be a labor's
id, codename, name, or any path inside its folder.

## Where the data comes from

| Source | How |
| --- | --- |
| **Manual** | Create / edit labors and trials in the UI → `data/db.json` |
| **Seed** | First run copies `data/seed.json` into `data/db.json` (a small demo set of example labors) |
| **Folder scan** | Every *scan root* is walked (depth 1–5) for folders with `.git`, `package.json`, `pyproject.toml`, `requirements.txt`, `Cargo.toml`, `go.mod`, `CLAUDE.md`, … Stack is inferred (react, cypress, playwright, torch, opencv, discord.js, c#…) |
| **Claude agents** | `~/.claude/agents/*.md`, `<project>/.claude/agents/`, plugin agents under `~/.claude/plugins/`, plus *extra hero paths* (Claude `.md` or Docker **cagent** `.yaml`) |
| **Claude skills** | `~/.claude/skills/*/SKILL.md`, `<project>/.claude/skills/`, plugin skills, plus *extra relic paths* |
| **The oracle's ear** | Reads Claude Code transcripts in `~/.claude/projects/**/*.jsonl` (newest first, capped at ~400 MB) to count subagent launches (`Task`/`Agent` → `subagent_type`), `Skill` calls and `/slash` invocations, and which folders had sessions. Read-only, nothing leaves the machine. Toggle in the Forge |
| **Hermes (GitHub)** | Set your user in the Forge for public repos, or put `GITHUB_TOKEN=` in `.env` (copy `.env.example`) for private repos |

Skills and agents that live in the cloud (claude.ai, Cowork) can't be scanned. Add them from the Heroes / Relics
views with **Manual entry**.

## Security

ARGUS can read your projects, agents and Claude transcripts, so the local API is locked down to this machine's
ARGUS page and to local tools you point at it.

- **Loopback only.** The API binds to `127.0.0.1` and refuses to start on any other address. It only answers
  requests whose `Host` is `localhost:<port>` or `127.0.0.1:<port>` (this stops DNS-rebinding attacks), and refuses
  any browser `Origin` other than the ARGUS UI's own (`:5177` in dev, `:7077` in prod). There are no CORS headers, so
  no other website can read a response.
- **A new token every start.** Each server start creates a random session token. Every `/api` call needs
  `Authorization: Bearer <token>`, except `GET /api/health`, which only returns `{ ok, at }`. The UI gets the token
  same-origin: from a `<meta name="argus-token">` tag the server injects into the page in prod, or from
  `GET /api/bootstrap` in dev (dev only, refused to cross-site callers). The token is never logged and never stored
  in the data dir.
- **The token file.** For curl, hooks and agents, the server writes the token to `~/.argus/token-<port>` (so `token-7077` by
  default; dir `0700`, file `0600`, written atomically) once it is listening, and deletes it when it stops. Each port
  gets its own file, so two instances never overwrite each other. Read it with `$(cat ~/.argus/token-7077)`. Override the folder
  with `ARGUS_TOKEN_DIR`; ARGUS refuses a folder inside the repo or the data dir.
- **One user per machine.** ARGUS assumes it is the only person's tool on this computer. The token file is readable by
  your own user account, so **any local process you run** (a script, an editor plugin, a dependency's install hook)
  can read the token and call the API. The file permissions keep the token out of casual reach; they are not a
  security boundary against code running as you, and ARGUS is not designed for machines shared between users.
- **Browser hardening.** The page is served with a strict Content-Security-Policy (`script-src 'self'`, no inline
  scripts or styles, `frame-ancestors 'none'`), plus `nosniff`, `no-referrer` and same-origin COOP/CORP headers.
  Request bodies must be `application/json` (415 otherwise) and at most 1 MB (413).
- **Ports.** `ARGUS_PORT` (API, default 7077) and `ARGUS_UI_PORT` (Vite, default 5177) move both sides together.

**Exposing it beyond this machine (don't).** `ARGUS_ALLOW_NON_LOOPBACK=1` with `ARGUS_HOST=0.0.0.0` lets the server
bind elsewhere, for example inside a container whose port you forward to your own `127.0.0.1`. Don't use it to open
ARGUS to your network: the API speaks plain HTTP, so the token and your data would cross the network
unencrypted, and the strict Host check refuses LAN addresses anyway. To use ARGUS from another machine, tunnel instead:
`ssh -L 7077:127.0.0.1:7077 <this-machine>`, then open `http://localhost:7077` there.

## Layout

```
server/          Express API (index.ts entry, app.ts routes, security.ts guards, scan.ts repos, claude.ts agents+skills, telemetry.ts, github.ts, db.ts)
shared/types.ts  Contracts shared by API and UI
src/             React UI — views/, components/, styles/ (theme.css tokens, effects.css, layout.css)
data/seed.json   Initial projects (db.json is created next to it and git-ignored)
```

Three glazes (color schemes) ship: **Melas** μέλας (Attic black-figure: terracotta and ochre on black), **Aegean**
Αἰγαῖον (deep sea blue with gold leaf) and **Gaia** Γαῖα (moss on old stone, bark and loam). Switch with the swatches in the top bar, in the Forge, or `Ctrl+K → glaze`; the
choice is saved.

Theme colors are RGB-triplet CSS variables at the top of `src/styles/theme.css`. To make your own, add a
`:root[data-theme='…']` block and register it in `THEMES` / `THEME_IDS` (`shared/types.ts`).

Fonts: **Cinzel** (inscription capitals, Latin only) for headings and labels, **EB Garamond** for body text and all
Greek, **JetBrains Mono** for paths and numbers.

### How ARGUS knows where a hero is employed

Only real, current work looks active. A hero stands beside a labor (on the map and in its company) while it works
there, and for 30 minutes after it returns. After that it goes back to the outer ring, and the guild strip says
"Idle · last on <labor>". Used-this-week is a quiet outline, never a pulse or a fill.

- **Heroes** are matched to a labor by the labor named in their task ("Themis checks **my-app** lint…"), else by
  the folder the launching session was in.
- A **session** counts as at work only while it is mid-turn: its last conversation line is a prompt, a tool call or a
  tool result (from the last 15 minutes). A session whose reply ended its turn is waiting for you, not working. File
  times are ignored, because Claude Code also writes bookkeeping lines into idle sessions.
- **Prometheus** (the main session) is matched by the folder the session is working in first, and by its latest
  prompt only when that folder belongs to no labor, since prompts often mention other projects.

Guild heroes are always on the map, even with shared heroes hidden.
