# Memory loop

The memory loop turns evidence a repository already has into review candidates. A person then decides what becomes knowledge.

```text
collect  ->  replay  ->  candidates  ->  promote (human only)
```

| Step | Command | Writes |
| --- | --- | --- |
| Collect | `verify`, `analyze-pr`, orchestration lanes, `learn draft`, note authors | `.playbook/memory/events/*.json`, `.playbook/memory/index.json`, notes, knowledge drafts |
| Replay | `pnpm playbook memory replay --json` | `.playbook/memory/replay-candidates.json` and `.playbook/memory/candidates.json` (same content) |
| Review | `pnpm playbook memory candidates --json`, `memory show <id>` | nothing |
| Promote | `pnpm playbook memory promote <candidate-id>` | `.playbook/memory/knowledge/{decisions,patterns,failure-modes,invariants}.json` |
| Inspect | `pnpm playbook memory status --json` | nothing |

## What replay collects

`memory replay` reads five sources. The `sources` block in its output reports each one as `read`, `missing` or `unreadable`, with file counts, items found, items ignored, and every skipped file with a reason.

| Source id | Input | One item is | Grouped by |
| --- | --- | --- | --- |
| `temporal-events` | Temporal memory events in `.playbook/memory/events/` listed by `.playbook/memory/index.json` | one event | event fingerprint |
| `repository-events` | Repository events (`event_type` set) in `.playbook/memory/events/` | one non-success event; successes are ignored | hash of event type + normalized cause + lane or command |
| `note-lessons` | `docs/playbook-notes/*.md` (top level only) and `docs/PLAYBOOK_NOTES.md` | one `Rule:`, `Pattern:`, `Failure Mode:` or `Decision:` line outside fenced code | the same lesson restated (token Jaccard similarity >= 0.6) |
| `knowledge-promotions` | `.playbook/knowledge-candidates.json` and `.playbook/knowledge-promotions.json` | one candidate labelled `proposed`, `compacted` or (legacy) `promoted`; a proposal counts once per distinct source event it cites (`event:` / `memory-event:` refs); related runs and other refs never add a recurrence | candidate id, joined to the events it cites |
| `learn-draft` | `.playbook/knowledge/candidates.json` from `learn draft` | one draft candidate | draft theme |

Note lessons map to candidate kinds: Rule -> `invariant`, Pattern -> `pattern`, Failure Mode -> `failure_mode`, Decision -> `decision`. Lesson text is cut to one line of at most 300 characters with control characters removed. Lines with fewer than three words count as ignored.

A `proposed`, `compacted` or legacy `promoted` label in the knowledge files is evidence that the same item recurred. It is not owner approval and never promotes anything on its own.

## The gate

A cluster becomes a candidate only when one of these holds:

- it recurred at least twice (two events, two note files, two lesson restatements), or
- it joins at least two sources (for example a note lesson restated by a knowledge candidate that cites the same events).

A cluster made only of repository events whose cause is just their outcome (for example `outcome:partial` with no failure text) has no cause to review; it is left out of the candidates, and the `threshold` block counts it in `excludedCauselessClusters` / `excludedCauselessUnits` (the text summary says how many).

At most 50 candidates are written, highest salience first. The `threshold` block reports how many clusters and items stayed below the gate and how many were cut by the cap. Candidate ids are stable: replaying the same inputs gives the same ids.

Replay obeys memory pressure (`.playbook/memory-pressure.json`). The `admission` block reports the band, the action (`admit`, `dedupe`, `rollup`, `skip`), the reason and whether the queue was written. In the normal band the queue is always written. In the warm and pressure bands an empty result that equals the stored queue is not rewritten; in the critical band only a result with candidates is written. When the queue is not written, the text summary says so and the stored queue is left unchanged.

`memory candidates` hides candidates last seen more than 30 days ago; `memory replay` text output says how many there are, and `memory candidates --include-stale` shows them. It also hides candidates a human already promoted (linked by a promoted entry's `candidateId` or `sourceCandidateIds`, whatever that entry's status); `--include-promoted` shows them. `ask`/`query --with-memory` knowledge hits apply the same rule, so a promoted item appears once, as promoted knowledge.

## Promotion is human only

Replay never writes knowledge. Only `memory promote <candidate-id>`, run by a person after review, copies a candidate into the knowledge files with its provenance. `open_question` candidates (learn drafts) cannot be promoted until they are rewritten as a concrete kind. Automation, CI and agents must not run `memory promote` against a real repository.

## Status

`memory status` reports repository events by type (and unreadable files), temporal events, note lessons found, the candidates last written by kind and source (with `open` = not yet promoted and `promoted` = already promoted by `candidateId` or `sourceCandidateIds`; `total` is the whole queue), promoted knowledge by kind and status, and the time of the last replay. The JSON shape is published as `packages/contracts/src/memory-status.schema.json`.
