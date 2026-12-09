# `pnpm playbook memory`

Inspect and review repository memory artifacts using thin, deterministic CLI surfaces.

## Subcommands

### `memory events`

List episodic events from `.playbook/memory/events` with optional filters (`--module`, `--rule`, `--fingerprint`, `--limit`, `--order`).

### `memory query`

Query normalized repository memory events with deterministic filtering and ordering.

Supported normalized filters:

- `--event-type`
- `--subsystem`
- `--run-id`
- `--subject`
- `--related-artifact`
- `--order`
- `--limit`

Summary views:

- `--view recent-routes`
- `--view lane-transitions --run-id <id>`
- `--view worker-assignments --run-id <id>`
- `--view artifact-improvements --related-artifact <path>`

### `memory replay`

Replay collected evidence into review candidates and write `.playbook/memory/replay-candidates.json` and `.playbook/memory/candidates.json`. Reads five sources (temporal events, non-success repository events, note lessons, knowledge candidates labelled proposed/compacted (or the legacy promoted label), and the `learn draft` file) and keeps a cluster only when it recurred at least twice or joins two sources, capped at 50. Clusters of repository events with no cause beyond their outcome (for example `outcome:partial`) are excluded and counted in `threshold.excludedCauselessClusters`. The `admission` block reports the memory-pressure band and whether the queue was written (it is left unchanged when admission is not `admit`). The output `sources` block lists each source as `read`, `missing` or `unreadable` with every skipped file and its reason. Replay never writes knowledge. See [memory loop](../REFERENCE/memory-loop.md).

### `memory status`

Read-only summary: repository events by type, temporal events, note lessons found, candidates by kind and source (`candidates.open` counts only the ones not yet promoted; `candidates.total` is the whole queue), promoted knowledge by kind and status, and the time of the last replay. JSON shape: `packages/contracts/src/memory-status.schema.json`.

### `memory candidates`

List replay candidates from `.playbook/memory/replay-candidates.json` (compat-written to `.playbook/memory/candidates.json`) for operator review.

JSON output now includes additive deterministic `source_metadata` per candidate so interop-derived candidates are identifiable through the existing memory family without introducing a new command family.

When `.playbook/memory/candidates.json` includes `interopDerivedCandidates`, matching entries are tagged with:

- `source_metadata.source = "interop-followup"`
- `source_metadata.derived_from_interop_followup = true`
- `source_metadata.interop_followup` (followup/request/receipt + deterministic provenance metadata)

All other candidates are tagged as replay-derived with:

- `source_metadata.source = "replay"`
- `source_metadata.derived_from_interop_followup = false`

Additive filter:

- `--source replay|interop-followup`
- `--kind <kind>`: filter by candidate kind (`decision|pattern|failure_mode|invariant|open_question`).
- `--include-stale`: include stale candidates in the listing.
- `--include-promoted`: include candidates a human already promoted. By default the listing shows open candidates only, and JSON adds `excludedPromoted` (the number hidden) when it is above zero.

Replay output remains candidate-only and is derived from memory evidence in `.playbook/memory/index.json` plus append-only event records under `.playbook/memory/events/*.json`; it does not read opaque raw logs directly.

Operator note: postmortem reconsolidation should enter here as a reviewed artifact flow — write the structured postmortem first, extract explicit candidates from that artifact, then review them through `memory` / `promote` surfaces without introducing a new command family or automatic promotion.

Retrieval review for promoted knowledge/doc recall remains on the `knowledge` family via `pnpm playbook knowledge review ...` and `pnpm playbook knowledge review record ...`; `memory` remains the lifecycle/promotion surface.

### `memory knowledge`

List promoted knowledge artifacts from `.playbook/memory/knowledge/*.json`.

Consolidation lives alongside this surface as `.playbook/memory/consolidation-candidates.json`: it summarizes replay candidates, preserves event/replay provenance, and keeps promotion explicit with `reviewRequired: true` instead of auto-promoting doctrine.

Options:

- `--kind decision|pattern|failure_mode|invariant`: filter by knowledge kind.
- `--include-superseded`: include superseded knowledge records.

### `memory outcome-feedback`

Read-only view of `.playbook/outcome-feedback.json`; fails if that artifact is missing. Reports outcome counts, per-outcome records with provenance refs, aggregated confidence / trigger-quality / stale-knowledge / trend signals, a `next_review_action`, and a `governance` block (defaults: candidate-only, no auto-promotion, no auto-mutation, review required).

### `memory policy-improvement`

Read-only view of `.playbook/policy-improvement.json`; fails if that artifact is missing. Reports candidate ranking adjustments, prioritization suggestions, repeated-blocker influence and confidence-trend notes with provenance refs, plus an `authority` block (defaults: read-only mutation, review-required promotion, forbidden rule mutation). Suggestions are candidate-only.

### `memory compaction`

Materialize and review `.playbook/memory/compaction-review.json`, a read-only review artifact that exposes deterministic compaction bucket decisions across replay, consolidation, and promotion depth.

Bucket decisions are first-class and filterable with `--decision`:

- `discard`
- `attach`
- `merge`
- `new_candidate`

Each entry includes canonical `reasonCodes`, replay/consolidation/event provenance, matched promoted knowledge provenance when present, and explicit review-only promotion metadata (`explicitOnly: true`, `reviewRequired: true`). This surface does **not** widen mutation authority and does **not** auto-promote doctrine.

### `memory pressure`

Inspect read-only memory pressure artifacts from:

- `.playbook/memory-pressure.json`
- `.playbook/memory-pressure-plan.json`

This command is inspection-only and does **not** add mutation paths.

Text output stays thin (`band@score` + action count). JSON keeps full detail and includes:

- score
- band
- hysteresis thresholds
- usage totals
- retention class summary
- ordered recommended actions from the current (or filtered) plan band

Lightweight filters:

- `--band normal|warm|pressure|critical`
- `--action dedupe|compact|summarize|evict`

### `memory pressure followups`

Expose the canonical deterministic followup artifact generated by the memory-pressure engine as a first-class read-only operator surface:

- `.playbook/memory-pressure-followups.json`

This surface remains proposal-only and does **not** introduce sweeping or mutation behavior.

Text output is intentionally brief-thin:

- current band
- affected targets
- top recommended actions
- next action

JSON output keeps full detail plus filtered operator slices for automation and review.

Lightweight filters:

- `--action dedupe|compact|summarize|evict`
- `--class canonical|compactable|disposable`
- `--band warm|pressure|critical`

### `memory replay-promotion`

Expose the canonical replay/promotion lifecycle contract as a first-class **read-only** operator surface:

- `.playbook/replay-promotion-system.json`

This subcommand reads the canonical artifact directly and does not rebuild lifecycle state in the CLI. JSON output remains full and additive, including:

- replay candidate inventory
- consolidation candidate inventory
- compaction review buckets
- salience and review-required status
- promotion-ready vs candidate-only boundaries
- lifecycle state summaries
- provenance refs

Text output stays brief-thin:

- status
- replay/promote summary counts
- top review-required boundaries
- next action

Lightweight filters:

- `--state candidate|promotion-ready|promoted|stale|superseded`
- `--bucket replay|consolidation|compaction|promotion`

Governance boundary:

- read-only inspection only
- no auto-promotion
- no mutation authority widening
- no new top-level command family

### `memory show <id>`

Show one memory candidate or promoted knowledge entry by id.

- Candidate responses include expanded event provenance when available.
- Knowledge responses preserve retirement/supersession state.

### `memory promote <candidate-id>`

Promote a reviewed replay candidate into local semantic memory artifacts:

- `.playbook/memory/knowledge/decisions.json`
- `.playbook/memory/knowledge/patterns.json`
- `.playbook/memory/knowledge/failure-modes.json`
- `.playbook/memory/knowledge/invariants.json`

Promotion remains explicit and reviewed: replay/consolidation artifacts never mutate knowledge automatically.

`--from-candidate <candidate-id>` is accepted as an alternative to the positional `<candidate-id>`.

### `memory retire <knowledge-id>`

Retire an existing promoted knowledge record without deleting provenance.

`--reason <text>` overrides the recorded retirement reason (default `Retired during human memory review.`).

### `memory supersede <knowledge-id> --by <successor-id>`

Mark one promoted knowledge record as superseded by another promoted record of the **same kind**, keeping a provenance pointer in both directions:

- the superseded record becomes `status: superseded`, gains `supersededBy: [<successor-id>]`, and keeps its own `provenance` untouched;
- the successor gains `supersedes: [<knowledge-id>]` and absorbs the superseded record's `sourceCandidateIds` and `sourceEventFingerprints`.

Usage errors exit non-zero without writing anything: missing `<knowledge-id>`, missing `--by`, `<knowledge-id>` equal to `--by`, unknown ids, or records of different kinds. `--by` may appear before or after the positional id.

### `memory prune`

Remove stale, duplicate, and superseded memory records so durable knowledge stays compact. **Prune is a dry-run preview by default**: it prints exactly what would be removed and why, and changes nothing on disk.

- `pnpm playbook memory prune` (or `--dry-run`) previews the removal plan.
- `pnpm playbook memory prune --apply` removes exactly the records the preview listed. `--apply` and `--dry-run` together are a usage error.

Removal reasons (each item reports `artifactPath`, `id`, `recordType`, `reason`, `detail`):

| `reason` | Scope | Rule |
| --- | --- | --- |
| `stale-candidate` | `.playbook/memory/candidates.json` | candidate `lastSeenAt` is older than 30 days |
| `duplicate-candidate` | `.playbook/memory/candidates.json` | same `fingerprint` as an earlier candidate; the first is kept |
| `superseded-knowledge` | `.playbook/memory/knowledge/*.json` | `status: superseded` or non-empty `supersededBy`; the successor keeps the `supersedes` pointer |
| `duplicate-knowledge` | `.playbook/memory/knowledge/*.json` | same `fingerprint` among remaining records; the most recently promoted is kept |

Retired records are never pruned (demotion keeps provenance), and prune never touches committed rules, docs, or contracts. JSON output is `{ command: "memory-prune", mode: "dry-run" | "apply", dryRun, items, updatedArtifacts, <per-reason counts> }`; items are ordered deterministically (artifact path, reason, id).

## Guarantees

- Pattern: **Fast Episodic Store, Slow Doctrine Store**.
- Rule: **Working Memory Is Not Doctrine**.
- Rule: **Retrieval Must Return Provenance**.
- Rule: **Replay, consolidation, compaction, and promotion must remain explicit, provenance-preserving layers.**
- Pattern: **observe -> replay -> consolidate -> compact -> review -> promote**.
- Failure Mode: **Memory Hoarding**.
- Failure Mode: **A canonical replay/promotion contract that remains internal-only leaves operators reviewing adjacent artifacts instead of the actual lifecycle boundary.**

## Retention classes (canonical policy inputs)

Pressure-control and compaction policy should classify memory artifacts into one of three classes:

| Class | Definition | Expected handling | Examples |
| --- | --- | --- | --- |
| `canonical` | Repository truth or audited policy/governance outputs that must remain stable and inspectable. | Never dropped by memory-pressure routines. Mutations only through canonical command boundaries. | `.playbook/repo-index.json`, `.playbook/repo-graph.json`, `.playbook/plan.json`, `.playbook/policy-apply-result.json`, `.playbook/policy-evaluation.json`, promoted knowledge under `.playbook/memory/knowledge/*.json`. |
| `compactable` | Valuable temporal evidence that should be reduced/summarized, not discarded first. | Prefer deterministic compaction (bucket/rewrite/attach/merge) before disposal. | `.playbook/memory/events/*.json`, `.playbook/memory/index.json`, `.playbook/memory/replay-candidates.json`, `.playbook/memory/consolidation-candidates.json`, `.playbook/memory/compaction-review.json`, `.playbook/memory/lifecycle-candidates.json`, `.playbook/test-autofix-history.json`. |
| `disposable` | Rebuildable, transient, or transport-local artifacts that do not carry canonical truth. | May be evicted first under pressure when not needed for active review/audit. | local temp/debug exports, intermediate CI transport snapshots, and one-off scratch artifacts outside canonical `.playbook/` contracts. |

Policy boundary notes:

- Structural intelligence (`repo-index`, `repo-graph`) stays canonical and is not temporal memory.
- Candidate/review artifacts remain non-doctrine until explicit promotion.
- This classification does **not** widen mutation authority; canonical remediation and promotion boundaries are unchanged.

## Memory pressure inspection (read-only)

`pnpm playbook status` includes additive memory-pressure inspection fields and points to the read-only artifacts `.playbook/memory-pressure.json` and `.playbook/memory-pressure-plan.json`.

Inspection payload includes:

- current pressure score and band
- hysteresis thresholds (`warm`, `pressure`, `critical`, and `hysteresis`)
- current usage totals (`usedBytes`, `fileCount`, `eventCount`)
- recommended actions already selected by the current pressure band
- action-plan summary from `.playbook/memory-pressure-plan.json`:
  - `current_band`
  - `highest_priority_recommended_actions` (compact top actions)
  - `counts_by_action_type` (`dedupe`, `compact`, `summarize`, `evict`)
- deterministic proposal-only action lanes by band (`warm`, `pressure`, `critical`) that sequence dedupe/compact/summarize/evict without automatic sweeping

### Pressure-band operator matrix (engine-aligned)

| Band | Intake behavior | Compaction behavior | Summarization behavior | Eviction eligibility |
| --- | --- | --- | --- | --- |
| `normal` | Admit by default; canonical/review-critical always admitted. | No pressure-lane compaction requirement. | None required by pressure plan. | None (no pressure eviction lane). |
| `warm` | Keep admitting, but dedupe repeated low-signal duplicates at intake. | Increase compaction cadence across compactable/disposable targets (proposal-only plan lane). | Not required in warm lane. | Not eligible in warm lane. |
| `pressure` | Low-signal repeats shift to rollups; other eligible events still admit. | Compact after summarize to preserve signal under budget (proposal-only lane). | Summarize low-signal runtime detail into deterministic rollups. | Not eligible in pressure lane. |
| `critical` | Strict gate: admit canonical, review-critical, or high-signal; skip low-value events. | Aggressive compaction across non-canonical classes (proposal-only lane). | Required before any disposable eviction is proposed. | Proposal-only and disposable-only, after summary requirement is satisfied; canonical is excluded. |

Governance framing:

- Rule: **Canonical governance artifacts are preserved; everything else earns retention under pressure.**
- Rule: **Pressure policy should shape intake before it starts deleting history.**
- Pattern: **Inspect first, then tighten intake, then plan compaction.**
- Pattern: **Pressure status -> pressure plan -> pressure followups.**
- Failure Mode: **Read-only pressure status is informative but not useful if intake behavior never changes.**
- Failure Mode: **A good pressure policy stays trapped in engine artifacts and never becomes an operator workflow.**
- Rule: **Pressure policy becomes operational only when recommended actions are surfaced through a first-class review surface.**

## Examples

```bash
pnpm playbook memory events --json
pnpm playbook memory query --event-type lane_transition --run-id run-123 --json
pnpm playbook memory query --view recent-routes --limit 5 --json
pnpm playbook memory replay --json
pnpm playbook memory status --json
pnpm playbook memory candidates --json
pnpm playbook memory candidates --source interop-followup --json
pnpm playbook memory knowledge --json
pnpm playbook memory compaction --json
pnpm playbook memory compaction --decision attach --json
pnpm playbook memory pressure --json
pnpm playbook memory pressure --band pressure --action compact --json
pnpm playbook memory pressure followups --json
pnpm playbook memory pressure followups --band pressure --action summarize --class compactable --json
pnpm playbook memory replay-promotion --json
pnpm playbook memory replay-promotion --state promotion-ready --bucket promotion --json
pnpm playbook memory show <id> --json
pnpm playbook memory promote <candidate-id> --json
pnpm playbook memory retire <knowledge-id> --json
pnpm playbook memory supersede <knowledge-id> --by <successor-id> --json
pnpm playbook memory prune --json
pnpm playbook memory prune --apply --json
```
