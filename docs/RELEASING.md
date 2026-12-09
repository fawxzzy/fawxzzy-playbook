# Releasing Playbook CLI

## 1) Build and test from the monorepo root

```bash
pnpm install
pnpm -r build
pnpm test
```

## Changelog Generator Contract

Playbook's deterministic changelog-generator work is documented in [docs/CHANGELOG-GENERATOR.md](./CHANGELOG-GENERATOR.md).

Current status:

- generator engine/config/CLI/CI work is implemented in the current tree
- the standalone `pnpm playbook changelog ...` CLI surface is implemented
- repo-specific changelog config lives at `.playbook/changelog-config.json`
- PR/manual CI integration now lives in `.github/workflows/changelog.yml`
- existing release ownership remains with `pnpm playbook release plan` and `pnpm playbook release sync`
- `docs/CHANGELOG.md` remains a managed release surface and changelog append stays blocked unless an explicit generated seam exists
- CI validates and generates changelog output, but it does not append to `docs/CHANGELOG.md`

## 2) Publish from CI on a version tag

Tag pushes (`v*`) trigger `.github/workflows/publish-npm.yml`, which attempts to publish the public Playbook package (`@fawxzzy/playbook`) and the internal runtime distribution set used by the CLI wrapper/fallback path, then packs and attaches the fallback tarball to the GitHub release. The npm publish steps only emit a warning when they fail, so the fallback tarball upload always continues.

Current distribution status (checked 2026-11-14): nothing is published to npm (`npm view @fawxzzy/playbook` and `npm view @fawxzzy/playbook-cli` return 404). The GitHub release fallback tarball is the only install path for consumers; find the current release on the [GitHub releases page](https://github.com/fawxzzy/playbook/releases) (`gh release list --repo fawxzzy/playbook --limit 1` prints it); releases can lag the packages on `main` (the version in `packages/cli/package.json`). Inside this repository, use `pnpm install && pnpm build && pnpm playbook <command>`.

## 3) Deterministic fallback artifact on each release

The publish workflow now packs `packages/cli-wrapper` and uploads a deterministic release asset for CI fallback consumers:

- Asset filename: `playbook-cli-<version>.tgz`
- Pattern: release tag `v<version>` carries the asset `playbook-cli-<version>.tgz` (the tag with the leading `v` removed); take `<version>` from the release you are installing on the releases page, not from this document.
- Release URL shape: `https://github.com/fawxzzy/playbook/releases/download/v<version>/playbook-cli-<version>.tgz`

The workflow enforces `tag version == packages/cli-wrapper package.json version` before uploading the tarball so the URL, version, and filename stay consistent. A release URL is only as stable as the release itself: GitHub release assets can be replaced or deleted by a maintainer, so do not treat the URL as immutable. Verify the tarball you downloaded by computing its sha256 and comparing it with the digest GitHub shows for that asset on the release page:

```bash
curl -fsSL -o playbook-cli-<version>.tgz https://github.com/fawxzzy/playbook/releases/download/v<version>/playbook-cli-<version>.tgz
sha256sum playbook-cli-<version>.tgz   # PowerShell: (Get-FileHash playbook-cli-<version>.tgz -Algorithm SHA256).Hash
```

Before upload, the release job now runs `node scripts/pack-release-fallback-asset.mjs`, which packs from `packages/cli-wrapper`, preserves the exact generated tarball as `dist/release/playbook-cli-<version>.tgz`, and asserts the tarball contains `package/bin/playbook.js`, `package/runtime/main.js`, and vendored `package/runtime/node_modules/**`.

## 4) Consumer pinning contract (Fawxzzy Fitness)

Consumer repositories must pin `PLAYBOOK_OFFICIAL_FALLBACK_SPEC` to the exact deterministic URL for the release they have chosen and verified (see the sha256 check above):

```bash
PLAYBOOK_OFFICIAL_FALLBACK_SPEC=https://github.com/fawxzzy/playbook/releases/download/v<version>/playbook-cli-<version>.tgz
```

This keeps producer (release asset) and consumer (fallback URL) ownership boundaries explicit and prevents URL/version/filename drift.

## 5) End-to-end fallback proof command

From this repository, run:

```bash
pnpm release:fallback:proof --version <version> --json
```

Optional consumer smoke validation (for real downstream proof):

```bash
pnpm release:fallback:proof --version <version> --consumer-repo /path/to/FawxzzyFitness --json
```

Use `--asset-path dist/release/playbook-cli-<version>.tgz` to prove a locally packed release artifact before upload, and add `--consumer-repo <path>` for a clean external consumer proof.

When `--consumer-repo` is provided, the command performs the clean-environment sequence:

1. `npm install`
2. package acquisition attempt (intentional miss)
3. fallback acquisition from the published tarball URL
4. prerequisite generation (`playbook index --json`, using the repo-local binary installed from the fallback tarball)
5. canonical ladder (`verify -> plan --out .playbook/plan.json -> apply --from-plan .playbook/plan.json`)
6. required artifact assertions (`.playbook/repo-graph.json`, `.playbook/plan.json`)

Fallback proof now reports artifact failures with deterministic categories:

- `missing_prerequisite_artifact`: prerequisite lifecycle step was not completed
- `stale_artifact`: artifact exists but predates the producer command run in this proof
- `invalid_artifact`: artifact exists but JSON/schema validation failed

Each artifact failure includes `artifactPath`, `reason`, `expectedProducerCommand`, `remediation`, and `severity` (`setup_precondition_fail` or `hard_fail`) in JSON output so consumer remediation is explicit.

## 5.1) Operational proof status tracking (required)

Record each real-network proof outcome in release notes/changelog with:

- producer proof result (`release asset fetch`, `tar integrity`, `canonical filename`)
- consumer proof result against Fawxzzy Fitness (`npm install`, intentional package miss, fallback acquisition, canonical ladder, artifact assertions)
- explicit drift callout when either side fails (producer or consumer)

Fallback is only considered operationally proven when both producer and consumer checks succeed in a network-capable environment.

Example remediation for a consumer repo:

```bash
cd /path/to/FawxzzyFitness
npm install
npm install --no-save https://github.com/fawxzzy/playbook/releases/download/v<version>/playbook-cli-<version>.tgz
node_modules/.bin/playbook index --json
node_modules/.bin/playbook verify --json
node_modules/.bin/playbook plan --json --out .playbook/plan.json
node_modules/.bin/playbook apply --from-plan .playbook/plan.json --json
```

## 6) Push the release tag

Create and push a git tag that matches the released version:

```bash
git tag v<version>
git push origin v<version>
```

## 5.2) Proof invariants

- Pattern: machine-readable packaging/release validation should prove external installability, not just internal monorepo correctness.
- Failure Mode: fallback artifacts that depend on unpublished workspace packages pass local assumptions but fail real external installation.
- Rule: release validation must include a clean external consumer proof before considering fallback packaging complete.

## 7) Reusable Workflow-Pack Consumers

The event-contract validation workflow for downstream repos is documented in [docs/contracts/EVENT_CONTRACT_WORKFLOW_CONSUMERS.md](./contracts/EVENT_CONTRACT_WORKFLOW_CONSUMERS.md).

Consumer release guidance:

- prefer released Playbook refs for workflow consumers
- treat `@main` as temporary proving-ground wiring only
- keep repo-owned contract and warehouse commands stable across workflow ref upgrades

Rollback guidance for a bad workflow release:

1. repin consumer repos to the last known good Playbook tag or commit
2. pause only the failing caller workflow if repinning is temporarily blocked
3. patch forward in Playbook on a new ref instead of forking the workflow into each consumer repo
