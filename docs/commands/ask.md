# `pnpm playbook ask`

Answer repository questions from machine-readable repository intelligence.

## Usage

```bash
pnpm playbook ask "where should a new feature live?"
pnpm playbook ask "where should a new feature live?" --repo-context
pnpm playbook ask "what modules are affected by this change?" --diff-context --json
pnpm playbook ask "what should I verify before merge?" --diff-context --mode concise
pnpm playbook ask "where should this live?" --repo-context --with-memory --json
pnpm playbook ask "summarize risk for this diff" --diff-context --with-memory
```

## Options

- `--mode <normal|concise|ultra>`: controls answer verbosity.
- `--repo-context`: injects trusted Playbook repository context (`.playbook/repo-index.json`, plus AI contract source metadata).
- `--module <name>`: narrows reasoning to one indexed module.
- `--diff-context`: narrows reasoning to changed files mapped through index intelligence.
- `--base <ref>`: optional base ref when `--diff-context` is enabled.
- `--with-memory`: read promoted memory back from the canonical store (`.playbook/memory/knowledge/*.json`) for the active context mode and report the store state in `context.memory`.
- `--with-repo-context-memory`, `--with-diff-context-memory`: legacy aliases for `--with-memory`, applied only to `--repo-context` / `--diff-context` prompts respectively.
- `--out <file>`: writes the same JSON document (wrapped in the standard artifact envelope) to `<file>`, in text and JSON mode; with `--json` it is also printed.

`--module` and `--diff-context` are mutually exclusive.

## Behavior

Supported repo-context governance questions now also include lightweight product-direction prompts such as:

- `what story should this change belong to?`
- `what pillar does this feature map to?`

These answers rely on the repo-scoped roadmap/story contract documented in `docs/roadmap/REPO_ROADMAP_SYSTEM.md`.


- Uses Playbook-managed intelligence instead of broad repository scanning.
- Returns deterministic answerability state in JSON (`answered-from-trusted-artifact`, `artifact-missing`, `artifact-stale`, or `unsupported-question`).
- Includes provenance descriptors in `context.sources` (for example `repo-index`, `repo-graph`, `module`, `diff`, `docs`, `ai-contract`).
- Memory descriptors (`memorySummary`, `memorySources`, `knowledgeHits`, `doctrineHits`, `recentRelevantEvents`, `memoryKnowledge`) are additive context fields when memory-aware hydration is enabled.
- With `--with-memory`, `context.memory` always reports the promoted store: `{ requested, available, store, promotedEntries, byKind, reason }`. A missing, empty, or unreadable store yields `available: false` with a `reason` naming the promote commands instead of silently returning nothing; an available store with no hit relevant to the question keeps `available: true` and says so in `reason`. Text output ends with a `Promoted memory: ...` line.
- Promoted entries whose provenance points at a repo-relative `.playbook/` artifact (for example the pattern review queue behind an approved pattern) are listed in `context.sources` under that path as-is.

Read-back loop: `pnpm playbook memory replay` → `pnpm playbook memory candidates --json` → `pnpm playbook memory promote <candidate-id>` (or `pnpm playbook patterns promote --id <id> --decision approve` for review-queue patterns) → `pnpm playbook ask "<question>" --repo-context --with-memory --json`.

## JSON output highlights

`pnpm playbook ask ... --json` returns:

- `answerability`
- `command`, `question`, `mode`, `modeInstruction`
- `answer`, `reason`
- `repoContext` and `scope`
- `context` including repository summary fields plus `context.sources` provenance metadata
