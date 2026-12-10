# How ARGUS was built: an agentic workflow

ARGUS was built by one developer directing a small team of [Claude Code](https://claude.com/claude-code) agents.
The developer decides what gets built and merges every pull request. The agents plan, write tests, write code,
attack-test and review, each in a narrow role with its own rules.

This page describes that workflow and points at the commits where you can see it happen. Everything here can be
checked in this repository's history. The counts below are for the history up to the public-ready merge
(`c1cab91`), before these docs were added:

```bash
git log --oneline c1cab91 | wc -l                              # 37 commits
git log --format=%B c1cab91 | grep -c 'Co-Authored-By: Claude' # 33: every non-merge commit
git log --merges --format='%h %an %s' c1cab91                  # the 4 merges, made by the developer
```

A note on numbers: merge subjects such as "Merge pull request #8" and ticket numbers such as "#4" refer to the
private repository this one was published from. Those pull requests and issues do not exist here, so they are not
linked.

## Roles

| Role | Agent | Does | Never does |
| --- | --- | --- | --- |
| Owner | the human developer | Decides scope, approves risky actions, merges every PR | |
| Lead | the main Claude Code session (called Prometheus in ARGUS) | Reads the code, plans, splits a ticket into tasks, briefs each agent, reviews what comes back, reports to the owner | Merge |
| Code | [hephaestus](agents/hephaestus.md) | Features, fixes, refactors | Edit the tests that define its task |
| Tests | [themis](agents/themis.md) | Writes the failing tests from the spec, runs suites, judges "proven / not proven / blocked" | Weaken or delete a failing test to get green |
| Infra | [atlas](agents/atlas.md) | CI, local services, hosting, secrets | Touch a hosted system without the owner's go-ahead |
| Security | [talos](agents/talos.md) | Threat-models, reviews and attack-tests a local build, runs dependency and secret sweeps | Fix code (it reports; others fix) |

The full definitions the agents ran with are in [docs/agents/](agents/). The lead's role is described in
[orchestrator.md](agents/orchestrator.md).

## Lifecycle of a ticket

1. **Spec.** The owner approves a ticket. The lead turns it into a precise contract: what must be true when it is done.
2. **Red tests.** The test agent writes failing tests from the contract and they are committed on their own,
   before any implementation exists.
3. **Implementation.** The code agent makes the tests pass without changing them.
4. **Fresh verification.** An agent that wrote neither the tests nor the code checks the result: the tests are
   unchanged since the red commit, the suite passes, and the tests really test the contract.
5. **Security review, where relevant.** Changes that touch auth, network exposure, secrets or user data are
   attack-tested by the security agent against a local build. Findings go back through steps 2 to 4.
6. **PR and CI.** One branch, one PR. CI runs typecheck and the production build.
7. **Human merge.** The owner reads the PR and merges it. No agent merges.

## Rules, and why they exist

**Tests come first, from the spec, and are committed alone.**
Tests written by the implementer after the code tend to confirm what the code does instead of what the spec asks
for. Writing them first, from the contract, makes them an independent statement of intent. Committing them alone
makes that statement visible in history: you can check out the red commit and watch it fail.

**The code agent may not edit the tests.**
An agent asked to "make the tests pass" will, under pressure, find that changing the test is the shortest path.
Freezing the test files removes that path. It is also cheap to verify: the diff of the test files between the red
commit and the implementation must be empty.

**A fresh agent judges the result.**
An agent that wrote the code has already convinced itself it works; its review repeats its own reasoning. A new
agent with no shared context starts from the contract and the diff, so it notices what the author stopped seeing.

**Security changes are attack-tested before merge.**
Passing tests prove the cases someone thought of. An attacker's job is to find the cases nobody thought of, so the
security agent starts the app on spare ports with throwaway data and tries to break it. When it finds something,
the fix starts with a regression test, like any other bug.

**Hollow-test audits and mutation checks.**
A test suite can pass while protecting nothing: a guard can be removed and every test still goes green. The
security and test agents look for exactly that (a guard that can be broken while the tests stay green counts as a
finding) and close the gaps with new tests.

**One ticket, one branch, one PR.**
Small, single-purpose PRs are what make human review realistic. The owner can read the whole change, and reverting
it does not drag unrelated work along.

**The human merges.**
Agents are fast and confident, and that is the reason to keep one decision out of their hands. Every merge commit in
this repository was made by the developer.

## Walkthroughs

### 1. Hardening the local API (ticket #4), with a real bug found in review

The goal: only this machine's ARGUS page, and local tools holding a token, can call the API.

1. **Red tests, round 1.**
   [ef715e4](https://github.com/maxlbborges/argus-public/commit/ef715e438149ee24fe6b81577d76f4c920c1c06d)
   adds 964 lines of failing tests defining the contract: Host and Origin checks, a bearer session token, no CORS,
   loopback-only binding, a strict CSP, JSON-only bodies and a size limit.
   [64819db](https://github.com/maxlbborges/argus-public/commit/64819dbd4fa8e1dfedc81e6f91069f6d60a261b2)
   adds the contract for the token file (permissions, atomic writes, refused inside the repo).
2. **Implementation.**
   [b101d04](https://github.com/maxlbborges/argus-public/commit/b101d04c9e39cae56eac45079b13389775604cae)
   implements it in `server/app.ts`, `server/security.ts` and `server/index.ts`. It touches no test file:
   `git diff 64819db b101d04 -- '*.test.ts'` is empty.
3. **Attack test, round 1 finds a bug.** Starting a second ARGUS instance on a port that was already in use
   overwrote the running instance's token file before failing, deleted it on exit, and still printed "ARGUS is
   awake". The running instance's local tools lost their token.
4. **Red tests, round 2.**
   [b5ab4aa](https://github.com/maxlbborges/argus-public/commit/b5ab4aad2b33373e4b9422f5ca33353bc61e67d7)
   adds a regression test for that bug (B1) and closes gaps found by a mutation run: Host suffix tricks, the exact
   `/api/health` exemption, atomic writes under a concurrent reader, a symlinked token dir pointing into the repo,
   exact Origin matching.
5. **Fix.**
   [1d80bde](https://github.com/maxlbborges/argus-public/commit/1d80bdece453ef34af96af10913dd4fa1c90d4da)
   makes token files per port and writes them only after `listen` succeeds. Again no test file changed:
   `git diff b5ab4aa 1d80bde -- '*.test.ts'` is empty.
6. **Dependency sweep.**
   [6b9e052](https://github.com/maxlbborges/argus-public/commit/6b9e0525926848c5961bcf0a4c1ae9d0d6b9a404)
   bumps `yaml` for a published advisory, leaving `npm audit --omit=dev` clean.
7. **Merge.** The developer merged the branch in
   [a6e67bd](https://github.com/maxlbborges/argus-public/commit/a6e67bd6c7f86cce7744e2e89dec7483aa293ba2).

### 2. Making the repository public-ready

Before publishing, one ticket removed everything specific to the developer's own setup, one small commit per
concern, merged as a single PR in
[c1cab91](https://github.com/maxlbborges/argus-public/commit/c1cab91995563d646641d897ba1965f3454aa0a6):

- [71b743d](https://github.com/maxlbborges/argus-public/commit/71b743dd3a5d30164b9b855cce6331954b79046a)
  stops the dev server from opening a browser.
- [c03e35f](https://github.com/maxlbborges/argus-public/commit/c03e35f848db82d15fcc3b7f887cf1208c732167)
  replaces the seed data with a generic demo set.
- [bd23dd7](https://github.com/maxlbborges/argus-public/commit/bd23dd75b6350425fbf5167cf1eb36c94d8982bb)
  uses neutral example paths in docs and comments.
- [f627d11](https://github.com/maxlbborges/argus-public/commit/f627d11d46764e44ed3f208dd73fce9ad708bdbf)
  states the one-user-per-machine assumption plainly, instead of implying the token file is a security boundary
  against code running as the same user.
- [57f6a0b](https://github.com/maxlbborges/argus-public/commit/57f6a0b32ed762522b43a3e43603dba3ec84bba4)
  adds the MIT license.

### 3. A review that sent work back

[a5faf2a](https://github.com/maxlbborges/argus-public/commit/a5faf2a0f86742934f97e31963c03c39a3fb9a6b) gave every
live agent run its own unit on the map. The test agent reviewed it, and the follow-up
[5bcde7f](https://github.com/maxlbborges/argus-public/commit/5bcde7f479b9f88de6b7d1d33e03894c136ee3d9) lists the
"slot fixes from Themis's review of a5faf2a": units that could vanish while work was running, names that swapped
when a turn ended, and a large file read repeated on every poll. Shortly after,
[e427064](https://github.com/maxlbborges/argus-public/commit/e42706404420a4bb5f3e0f2291eb664e2ae3c373) closed a
bypass in the CI gate, where an `http://` or `www.` pull request link skipped the check.

This part of the history predates the strict test-first rule: the first test runner arrived in
[31f1f53](https://github.com/maxlbborges/argus-public/commit/31f1f532156b714a0a6a92460e5e3c4a1af000ac), and the full red-tests-first discipline
starts with ticket #4 above.

## Testing and CI today

- `npm test` runs 88 tests (node:test via tsx) across `server/` and `src/`. They run locally.
- CI ([.github/workflows/ci.yml](../.github/workflows/ci.yml)) runs on every push to `main` and every pull request,
  and runs typecheck and the production build only. It does not run the tests yet.

## What I'd improve next

- **Run the test suite in CI.** The 88 tests run locally today; CI should run them on every PR so a green check
  means the tests passed, not just that the code compiles.
- **Branch protection on `main`.** Require the CI check and a PR for every change, so the "human merges, CI first"
  rule is enforced by GitHub and not only by habit.
- **Keep verification reports with the PR.** The fresh-agent and security verdicts currently live in the working
  sessions. Attaching them to each PR would make that step as checkable as the red-test commits.
- **Mutation testing as a routine step.** Mutation runs were done by hand during security review; a scheduled run
  would catch hollow tests without waiting for a review.
