# `pnpm playbook ai-context`

Print deterministic AI bootstrap context for Playbook-aware tooling.

## Usage

```bash
pnpm playbook ai-context
pnpm playbook ai-context --json
```

## Behavior

- Reports repository summary, architecture classification, and local CLI preference.
- Reports repository-intelligence artifact availability (`.playbook/repo-index.json`).
- Includes control-plane artifact pointers and read-only consumed runtime manifest context from `.playbook/runtime-manifests.json`.
- Prints the preferred operating ladder and remediation workflow guidance.
- Includes a curated `productCommands` list for bootstrap/canonical command discovery.
- Includes memory guidance fields that describe preferred memory command surfaces and the read-back loop (`memory replay` → `memory candidates` → `memory promote` → `ask --with-memory`).
- Reports `memoryState`, read live from disk on every run (never from the context snapshot cache):
  - `promotedKnowledge`: per kind (`decision`, `pattern`, `failure_mode`, `invariant`) the artifact under `.playbook/memory/knowledge/`, `present`, `readable`, total `entries` and `active` entries, plus `totalActive`.
  - `pendingCandidates`: `memoryReplay` (`.playbook/memory/candidates.json`, excluding candidates already promoted) and `patternReview` (`.playbook/pattern-review-queue.json`) counts.
  - A missing file counts as `0` with `present: false`; an unparseable file reports `readable: false`.

## JSON output

`pnpm playbook ai-context --json` returns:

- `schemaVersion`
- `command`
- `repo`
- `repositoryIntelligence`
- `controlPlaneArtifacts`
- `runtimeManifests`
- `operatingLadder`
- `productCommands`
- `riskAwareContext`
- `memoryState`
- `guidance`

## Related commands

- `pnpm playbook ai-contract --json`
- `pnpm playbook context --json`
