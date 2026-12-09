# `pnpm playbook query`

Query deterministic repository intelligence contracts from `.playbook/repo-index.json`.

## Usage

- `pnpm playbook query architecture`
- `pnpm playbook query modules --with-memory --json`
- `pnpm playbook query dependencies`
- `pnpm playbook query dependencies workouts --json`
- `pnpm playbook query impact workouts`
- `pnpm playbook query risk workouts --json`
- `pnpm playbook query docs-coverage workouts --json`
- `pnpm playbook query rule-owners`
- `pnpm playbook query module-owners workouts --json`
- `pnpm playbook query test-hotspots --json`
- `pnpm playbook query patterns --json`
- `pnpm playbook query pattern-review --json`
- `pnpm playbook query promoted-patterns --json`
- `pnpm playbook query runs --json`
- `pnpm playbook query run --id <run-id> --json`

## Implemented behavior

`pnpm playbook query` is read-only. It does not regenerate repository intelligence artifacts.

Base-field normalization accepts supported field names, the explicit `deps` alias, and unambiguous field phrases. Inherited JavaScript property names such as `constructor` and `__proto__` are not aliases: they produce the unsupported-field error before repository-index access, including when the index is absent. Raw and enveloped index artifacts follow the same rule (`PB-V03-QUERY-001`).

Pattern knowledge graph support is currently exposed as engine query utilities for deterministic artifact reads (`read/list/get/filter/related/instances/evidence`) over `.playbook/pattern-knowledge-graph.json`; no mutation path is introduced in this phase.

Base fields (read from `.playbook/repo-index.json`):

- `architecture`
- `framework`
- `language`
- `modules`
- `workspace`
- `tests`
- `configs`
- `database`
- `rules`

Specialized fields/subqueries:

- `dependencies` (`pnpm playbook query dependencies [module]`)
- `impact` (`pnpm playbook query impact <module>`)
- `risk` (`pnpm playbook query risk <module>`)
- `docs-coverage` (`pnpm playbook query docs-coverage [module]`)
- `rule-owners` (`pnpm playbook query rule-owners [rule-id]`)
- `module-owners` (`pnpm playbook query module-owners [module]`)
- `test-hotspots`
- `patterns`
- `pattern-review` (candidates not yet decided; rejections recorded in `.playbook/pattern-review-decisions.json` stay hidden until their evidence changes)
- `promoted-patterns`
- `pattern-graph` (engine read-only artifact query plane for `.playbook/pattern-knowledge-graph.json`; currently library-level)
- `runs`
- `run` (`pnpm playbook query run --id <run-id>`)

### Options

- `--json` / `--format json`: machine-readable output
- `--out <path>`: write JSON artifact (JSON mode)
- `--with-memory`: include additive memory descriptors for base-field queries

`--with-memory` is additive and only applies to base-field query responses. Returned memory descriptors may include:

- `memorySummary`
- `memorySources`
- `knowledgeHits`
- `doctrineHits`
- `recentRelevantEvents`
- `memoryKnowledge`
- `memory`: the promoted store state for `.playbook/memory/knowledge` (`available`, `promotedEntries`, `byKind`, `reason`); a missing or empty store yields `available: false` with a `reason` instead of an empty result with no explanation.

### Governed doctrine layer

When `--with-memory` is set, `doctrineHits` composes the fourth layer of the repository memory contract (`docs/architecture/REPOSITORY_MEMORY_SYSTEM_V1.md`) with structural and episodic memory. It reads only records with `lifecycle: promoted` (and not `imported-provenance`) from the committed registry `docs/doctrine/atlas-engineering-doctrine-registry.v1.json`. Candidate, retired, and superseded records are never returned.

Each hit carries `id`, `kind`, `status`, `statement`, `appliesTo`, and `provenance` (`sourceFile`, `entryId`, `status`, sorted `evidenceRefs`). Hits are relevance-scored against the query target, ordered by relevance then `id`, and capped. A missing, unreadable, or unrecognized registry yields `doctrineHits: []` and a `memorySources` entry (`kind: doctrine-registry`) with `available: false`; it is not an error. Without `--with-memory` output is unchanged.

## JSON contracts

Dependency query:

```json
{
  "schemaVersion": "1.0",
  "command": "query",
  "type": "dependencies",
  "module": "workouts",
  "dependencies": ["users"]
}
```

Run lookup query:

```json
{
  "schemaVersion": "1.0",
  "command": "query",
  "type": "run",
  "run": {
    "schemaVersion": "1.0",
    "kind": "orchestration-execution-run-state",
    "run_id": "pb-exec-abc123def456",
    "status": "running",
    "eligible_lanes": [],
    "lanes": {}
  }
}
```
