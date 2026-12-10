# Agent definitions

The five roles that built ARGUS. How they work together is described in
[../agentic-workflow.md](../agentic-workflow.md).

| Agent | Role |
| --- | --- |
| [orchestrator](orchestrator.md) | Lead: the main session. Plans, splits the work, briefs, reviews, never merges |
| [hephaestus](hephaestus.md) | Code: features, fixes, refactors |
| [themis](themis.md) | Tests: red tests from the spec, running suites, verdicts |
| [atlas](atlas.md) | Infra: CI, local services, hosting, secrets |
| [talos](talos.md) | Security: threat models, reviews, local attack tests, sweeps |

The four agent files are Claude Code subagent definitions (YAML front matter plus a system prompt). They are the
definitions the agents ran with, lightly edited for publication: personal names, local paths and machine-specific
setup were removed.
