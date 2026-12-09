# `pnpm playbook verify`

## What it does
Runs deterministic governance rule checks and reports policy findings.

## Common usage
- `pnpm playbook verify`
- `pnpm playbook verify --ci`
- `pnpm playbook verify --json`
- `pnpm playbook verify --json --explain`
- `pnpm playbook verify --policy --json`
- `pnpm playbook verify --local --json`
- `pnpm playbook verify --local-only --json`
- `pnpm playbook verify --phase preflight --json --out .playbook/verify-preflight.json`
- `pnpm playbook verify --baseline main --json`
- `pnpm playbook verify --baseline main --format sarif --out .playbook/verify.sarif`

## Local-first verification

`verify` now supports a first-class local verification gate that does not depend on GitHub or any other remote provider.

- `--local` runs normal Playbook governance verification and the repo-defined local gate together.
- `--local-only` skips governance rule evaluation and runs only the repo-defined local gate.
- Playbook resolves the local gate from `playbook.config.json -> verify.local.command` first, then `package.json#scripts.verify:local`, then the optional configured fallback script.
- Successful and failing local runs both write durable evidence:
  - `.playbook/local-verification-receipt.json`
  - `.playbook/local-verification-receipts.json`
  - `.playbook/local-verification/*.stdout.log`
  - `.playbook/local-verification/*.stderr.log`

The JSON payload adds `verificationMode`, `workflow`, and `localVerification` when a local gate is requested.

Temporary repo-local CI replacement contract:

```bash
pnpm playbook verify --local --json
pnpm playbook verify --local-only --json
```

## Phase and rule selection

`verify` can now run a deterministic low-cost subset before the full repository gate.

- `--phase preflight` currently selects only `release.version-governance`.
- `release.version-governance` fails closed in a repo whose `docs/CHANGELOG.md` has the managed `PLAYBOOK:CHANGELOG_RELEASE_NOTES` markers: when the release plan cannot be built (for example a prerelease package version) verify fails with `release.governance.error` naming the error. In a repo without the markers it keeps passing and adds one `release-governance-skipped` warning instead.
- `--rule <id>` restricts execution to explicit rule ids without teaching CI any workflow-local semver logic.
- JSON output includes `phase` and `selectedRules` so `.playbook/verify-preflight.json` stays machine-auditable.
- The full later `pnpm playbook verify --json` run remains the final merge authority.

Canonical cheap CI preflight:

```bash
pnpm playbook release plan --json --out .playbook/release-plan.json
pnpm playbook verify --phase preflight --json --out .playbook/verify-preflight.json
```

## Baseline-aware finding state

`verify --baseline <ref>` persists a stable finding-state artifact at `.playbook/finding-state.json`.

- Finding identity is derived from rule id, normalized location, baseline ref, and evidence hash.
- Finding triage states are `new`, `existing`, `resolved`, and `ignored`.
- The finding-state artifact is deterministic and repo-local.

## SARIF delivery mode

`verify --format sarif` emits a raw SARIF 2.1.0 log over the same deterministic verify payload.

- SARIF is a delivery mode only; it does not create a second analysis engine.
- Results carry Playbook fingerprints for `findingId`, `evidenceHash`, `normalizedLocation`, and `baselineRef` when that evidence is available.
- `--out` writes the raw SARIF log directly instead of the Playbook JSON envelope.
- GitHub-check output remains a later delivery mode and is not part of this slice.

## Policy mode

`--policy` evaluates verify findings against `verify.policy.rules` in `playbook.config.json`.

- A wrong-type rule list, entry or policy list in `playbook.config.json` fails verify with `config.invalid` naming the key. The same applies when the config itself, `verify`, `verify.rules`, `verify.policy`, `verify.local`, `docs`, `analyze`, `memory`, `memory.pressurePolicy` or `memory.pressurePolicy.watermarks` is not an object; Playbook then uses the defaults for that key. A config file that is not valid JSON still stops verify with exit 1.
- Configured policy rules are treated as enforcement gates.
- An id in `verify.policy.rules` that is neither a registered verify rule (`pnpm playbook rules`) nor a declared policy id fails `--policy` with a `config.invalid` finding: `playbook.config.json: unknown rule id(s) in verify.policy.rules: <ids>. Valid rule ids: <ids>.` JSON, SARIF and `--out` are still produced.
- Violations and `config.invalid` failures return exit code `3`.
- In policy output, policy violations and `config.invalid` are errors; other verify failures remain informational.
- JSON responses include a `policyViolations` array.

## Contract notes
- JSON output uses a stable response envelope (`schemaVersion`, `command`, `ok`, `exitCode`).
- Findings are deterministic and sorted for machine consumption.
- Baseline-aware verify output can include `findingState` when `--baseline` is used.
- Policy failures return exit code `3`.
- Local-first runs write a durable local receipt that is authoritative for verification, while publishing and deployment remain separate workflow fields.
- `--run-id <id>` attaches the verify step to an existing execution run.
- Plugin rules are discovered through the shared engine rule catalog used by `plan`, `apply`, `fix`, `status` and `rules`; see [PLUGIN_CONTRACT_V1](../contracts/PLUGIN_CONTRACT_V1.md) for discovery and load-failure behavior.


## Command-surface guarantees

- `--help` is side-effect free and does not run verification or write artifacts.
- Missing-input and command-surface failures emit the standard deterministic CLI result envelope in `--json` mode.
- Owned artifacts are explicit: optional `--out` findings artifact, local verification receipt/log artifacts when requested, plus execution run-state attachments when run metadata is present.


## Release/version governance gate

`verify` now fails closed for release-relevant diffs when canonical version governance is missing or inconsistent.

It checks three deterministic cases from repository evidence:
- missing required version bump for release-relevant package changes
- inconsistent lockstep `versionGroups`
- stable contract expansion without the corresponding applied package/changelog release updates

In text mode, failed runs also print compact `Next actions` so CI and local shells can reuse the canonical verify output instead of custom workflow logic.

Normal Playbook CI now follows `release plan -> preflight verify -> tests -> full verify`. The reusable action materializes `.playbook/release-plan.json`, runs `verify --phase preflight --json --out .playbook/verify-preflight.json` for cheap early release-governance failures, exits before `pnpm test` when that preflight is already sufficient to block, and still keeps the later full `.playbook/verify.json` run as merge authority. The underlying `.playbook/*` artifacts remain canonical and separate; `verify` still owns merge authority.

For local-first operation, the equivalent gate is repo-defined `verify:local` surfaced through `pnpm playbook verify --local` or `pnpm playbook verify --local-only`. GitHub remains an optional transport, not required verification truth.

- Rule: Diff-based release governance should fail before expensive test execution when canonical preflight evidence is already sufficient.
- Pattern: Release plan -> preflight verify -> tests -> full verify.
- Pattern: Local receipt -> optional publish sync -> optional deployment handoff.
- Failure Mode: Late release-governance failures waste CI time and make correct policy failures look like random downstream breakage.
- Failure Mode: Treating remote provider status as mandatory verification truth keeps local execution subordinate to one external platform.
