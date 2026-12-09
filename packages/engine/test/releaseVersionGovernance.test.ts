import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { assessReleaseSync, evaluateReleaseGovernance, readVersionPolicy, verifyReleaseGovernance } from '../src/release/index.js';
import { verifyRepo } from '../src/verify/index.js';

const BREAKING_CHANGE_MARKER = ['BREAKING', 'CHANGE'].join(' ');
const createdRepos: string[] = [];
const GIT_FIXTURE_TEST_TIMEOUT_MS = 60_000;
let baselineTemplateRoot: string | null = null;

const run = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

const writeJson = (filePath: string, value: unknown): void => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n');
};

const write = (filePath: string, value: string): void => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, value);
};

const ensureBaselineTemplateRoot = (): string => {
  if (baselineTemplateRoot) {
    return baselineTemplateRoot;
  }

  const templateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-release-verify-template-'));
  run(templateRoot, 'init');
  run(templateRoot, 'config', 'user.email', 'playbook@example.com');
  run(templateRoot, 'config', 'user.name', 'Playbook');
  run(templateRoot, 'config', 'core.autocrlf', 'false');
  run(templateRoot, 'config', 'core.safecrlf', 'false');

  writeJson(path.join(templateRoot, 'packages', 'alpha', 'package.json'), { name: '@scope/alpha', version: '1.2.3' });
  writeJson(path.join(templateRoot, 'packages', 'beta', 'package.json'), { name: '@scope/beta', version: '1.2.3' });
  writeJson(path.join(templateRoot, '.playbook', 'version-policy.json'), {
    schemaVersion: '1.0',
    kind: 'playbook-version-policy',
    breakingChangeMarkers: [BREAKING_CHANGE_MARKER],
    versionGroups: [{ name: 'lockstep', packages: ['@scope/alpha', '@scope/beta'] }]
  });
  write(path.join(templateRoot, 'docs', 'CHANGELOG.md'), `# Changelog\n\n<!-- PLAYBOOK:CHANGELOG_RELEASE_NOTES_START -->\n- Existing release note.\n<!-- PLAYBOOK:CHANGELOG_RELEASE_NOTES_END -->\n`);
  write(path.join(templateRoot, 'docs', 'commands', 'verify.md'), '# verify\n');
  run(templateRoot, 'add', '.');
  run(templateRoot, 'commit', '-m', 'baseline');
  baselineTemplateRoot = templateRoot;
  return templateRoot;
};

const createRepo = (): { repoRoot: string; baseSha: string } => {
  const templateRoot = ensureBaselineTemplateRoot();
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-release-verify-'));
  fs.rmSync(repoRoot, { recursive: true, force: true });
  fs.cpSync(templateRoot, repoRoot, { recursive: true });
  createdRepos.push(repoRoot);
  const baseSha = run(repoRoot, 'rev-parse', 'HEAD');
  return { repoRoot, baseSha };
};

afterEach(() => {
  for (const repoRoot of createdRepos.splice(0, createdRepos.length)) {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

describe('verifyReleaseGovernance', () => {
  it('fails when public contract expansion lands without version governance updates', () => {
    const { repoRoot, baseSha } = createRepo();
    const contractPath = path.join(repoRoot, 'packages', 'contracts', 'src', 'new-contract.schema.json');
    write(contractPath, '{"type":"object"}\n');
    run(repoRoot, 'add', 'packages/contracts/src/new-contract.schema.json');

    const failures = verifyReleaseGovernance(repoRoot, { baseRef: 'HEAD~0', baseSha });

    expect(failures.map((failure) => failure.id)).toContain('release.contractExpansion.releasePlan.required');
    expect(failures.map((failure) => failure.id)).toContain('release.requiredVersionBump.missing');
  }, GIT_FIXTURE_TEST_TIMEOUT_MS);

  it('does not count a CRLF-only rewrite of the changelog as a managed changelog update', () => {
    const { repoRoot, baseSha } = createRepo();
    write(path.join(repoRoot, 'packages', 'contracts', 'src', 'new-contract.schema.json'), '{"type":"object"}\n');
    run(repoRoot, 'add', 'packages/contracts/src/new-contract.schema.json');
    writeJson(path.join(repoRoot, 'packages', 'alpha', 'package.json'), { name: '@scope/alpha', version: '1.3.0' });
    writeJson(path.join(repoRoot, 'packages', 'beta', 'package.json'), { name: '@scope/beta', version: '1.3.0' });
    const changelogPath = path.join(repoRoot, 'docs', 'CHANGELOG.md');
    write(changelogPath, fs.readFileSync(changelogPath, 'utf8').replace(/\n/g, '\r\n'));

    const failures = verifyReleaseGovernance(repoRoot, { baseRef: 'HEAD~0', baseSha });

    expect(failures).toEqual([
      expect.objectContaining({
        id: 'release.contractExpansion.releasePlan.required',
        evidence: expect.stringContaining('package_updates_present=true; changelog_updated=false')
      })
    ]);
  }, GIT_FIXTURE_TEST_TIMEOUT_MS);

  it('fails closed with the error when a repo with managed changelog markers cannot build a release plan', () => {
    const { repoRoot } = createRepo();
    // A prerelease base version cannot be bumped by the plan builder, so plan creation throws.
    writeJson(path.join(repoRoot, 'packages', 'alpha', 'package.json'), { name: '@scope/alpha', version: '1.2.3-beta.1' });
    writeJson(path.join(repoRoot, 'packages', 'beta', 'package.json'), { name: '@scope/beta', version: '1.2.3-beta.1' });
    run(repoRoot, 'commit', '-am', 'prerelease');
    const baseSha = run(repoRoot, 'rev-parse', 'HEAD');
    write(path.join(repoRoot, 'packages', 'contracts', 'src', 'new-contract.schema.json'), '{"type":"object"}\n');
    run(repoRoot, 'add', '.');

    const failures = verifyReleaseGovernance(repoRoot, { baseRef: 'HEAD~0', baseSha });

    expect(failures).toEqual([
      expect.objectContaining({
        id: 'release.governance.error',
        evidence: expect.stringContaining('Unsupported version format for release plan mutation: 1.2.3-beta.1')
      })
    ]);
  }, GIT_FIXTURE_TEST_TIMEOUT_MS);

  // The changed-file read ran outside the governance try, so a failed git diff (a bad base, or ENOBUFS on a huge diff)
  // crashed verify instead of giving the explicit governance outcome.
  it('fails closed with release.governance.error when the changed-file diff cannot be read', () => {
    const { repoRoot } = createRepo();
    const missingSha = '0'.repeat(40);

    const failures = verifyReleaseGovernance(repoRoot, { baseRef: 'gone', baseSha: missingSha });

    expect(failures).toEqual([
      expect.objectContaining({ id: 'release.governance.error', evidence: expect.stringContaining(`base_sha=${missingSha}`) })
    ]);
  }, GIT_FIXTURE_TEST_TIMEOUT_MS);

  it('keeps passing but reports an explicit skip when a repo without managed changelog markers cannot build a plan', () => {
    const { repoRoot, baseSha } = createRepo();
    write(path.join(repoRoot, 'docs', 'CHANGELOG.md'), '# Changelog\n\n- Hand-written notes.\n');
    write(path.join(repoRoot, 'packages', 'contracts', 'src', 'new-contract.schema.json'), '{"type":"object"}\n');
    run(repoRoot, 'add', '.');

    const result = evaluateReleaseGovernance(repoRoot, { baseRef: 'HEAD~0', baseSha });

    expect(result.failures).toEqual([]);
    expect(result.warnings).toEqual([
      expect.objectContaining({ id: 'release-governance-skipped', message: expect.stringContaining('changelog target docs/CHANGELOG.md is unmanaged') })
    ]);
    // The skip is a repo condition: a base sha in the evidence would give the warning a new finding id on every base.
    expect(result.warnings[0]?.evidence).not.toContain(baseSha);
    expect(verifyReleaseGovernance(repoRoot, { baseRef: 'HEAD~0', baseSha })).toEqual([]);
  }, GIT_FIXTURE_TEST_TIMEOUT_MS);

  it('surfaces the skip as a verify warning without failing verify', () => {
    const { repoRoot } = createRepo();
    run(repoRoot, 'branch', '-M', 'main');
    run(repoRoot, 'checkout', '-b', 'feature');
    write(path.join(repoRoot, 'docs', 'CHANGELOG.md'), '# Changelog\n\n- Hand-written notes.\n');
    write(path.join(repoRoot, 'packages', 'contracts', 'src', 'new-contract.schema.json'), '{"type":"object"}\n');
    run(repoRoot, 'add', '.');
    run(repoRoot, 'commit', '-m', 'contract without managed changelog');

    const report = verifyRepo(repoRoot, { ruleIds: ['release.version-governance'] });

    expect(report.failures).toEqual([]);
    expect(report.warnings.map((warning) => warning.id)).toContain('release-governance-skipped');
  }, GIT_FIXTURE_TEST_TIMEOUT_MS);

  it('reports no skip when the release plan builds', () => {
    const { repoRoot, baseSha } = createRepo();
    write(path.join(repoRoot, 'docs', 'commands', 'release.md'), '# release\nupdated\n');
    run(repoRoot, 'add', 'docs/commands/release.md');

    expect(evaluateReleaseGovernance(repoRoot, { baseRef: 'HEAD~0', baseSha })).toEqual({ failures: [], warnings: [] });
  }, GIT_FIXTURE_TEST_TIMEOUT_MS);

  it('does not fail for docs-only changes', () => {
    const { repoRoot, baseSha } = createRepo();
    const releaseDocPath = path.join(repoRoot, 'docs', 'commands', 'release.md');
    write(releaseDocPath, '# release\nupdated\n');
    run(repoRoot, 'add', 'docs/commands/release.md');

    const failures = verifyReleaseGovernance(repoRoot, { baseRef: 'HEAD~0', baseSha });

    expect(failures).toEqual([]);
  }, GIT_FIXTURE_TEST_TIMEOUT_MS);


  it('ignores the tracked release-plan artifact when classifying release bumps', () => {
    const { repoRoot, baseSha } = createRepo();
    writeJson(path.join(repoRoot, '.playbook', 'release-plan.json'), {
      schemaVersion: '1.0',
      kind: 'playbook-release-plan',
      summary: {
        recommendedBump: 'major',
        reasons: [BREAKING_CHANGE_MARKER]
      }
    });
    run(repoRoot, 'add', '.playbook/release-plan.json');

    const failures = verifyReleaseGovernance(repoRoot, { baseRef: 'HEAD~0', baseSha });

    expect(failures).toEqual([]);
  }, GIT_FIXTURE_TEST_TIMEOUT_MS);

  it('fails deterministically for lockstep mismatch', () => {
    const { repoRoot, baseSha } = createRepo();
    writeJson(path.join(repoRoot, 'packages', 'alpha', 'package.json'), { name: '@scope/alpha', version: '1.2.4' });

    const failures = verifyReleaseGovernance(repoRoot, { baseRef: 'HEAD~0', baseSha });

    expect(failures).toEqual([
      expect.objectContaining({ id: 'release.versionGroup.inconsistent' })
    ]);
  }, GIT_FIXTURE_TEST_TIMEOUT_MS);

  it.each([
    [{ versionGroups: [{ name: 'lockstep', packages: '@scope/alpha' }] }, 'versionGroups[0].packages must be an array of strings (got string)'],
    [{ versionGroups: { name: 'lockstep', packages: ['@scope/alpha'] } }, 'versionGroups must be an array (got object)'],
    [{ breakingChangeMarkers: 'BREAKING' }, 'breakingChangeMarkers must be an array of strings (got string)']
  ])('rejects a wrong-type version policy value by key instead of silently disabling lockstep (%j)', (policy, expected) => {
    const { repoRoot } = createRepo();
    writeJson(path.join(repoRoot, '.playbook', 'version-policy.json'), { schemaVersion: '1.0', kind: 'playbook-version-policy', ...policy });

    expect(() => readVersionPolicy(repoRoot)).toThrow(`.playbook/version-policy.json: ${expected}.`);
  }, GIT_FIXTURE_TEST_TIMEOUT_MS);

  it('keeps release sync idempotent by deriving next version from baseRef version', () => {
    const { repoRoot, baseSha } = createRepo();
    const featurePath = path.join(repoRoot, 'packages', 'alpha', 'src', 'feature.ts');
    write(featurePath, 'export const value = 1;\n');
    run(repoRoot, 'add', featurePath);

    const initial = assessReleaseSync(repoRoot, { baseRef: baseSha, mode: 'check' });
    const alphaTask = initial.plan.tasks.find((task) => task.task_kind === 'release-package-version' && task.file === 'packages/alpha/package.json');
    expect(alphaTask?.provenance.next_version).toBe('1.2.4');
    expect(initial.hasDrift).toBe(true);
    const initialChangelogTask = initial.plan.tasks.find((task) => task.task_kind === 'docs-managed-write');
    const initialManagedBlock = initialChangelogTask?.write?.content ?? '';
    expect((initialManagedBlock.match(/## 1\.2\.4 - 2026-03-27/g) ?? []).length).toBeLessThanOrEqual(1);

    writeJson(path.join(repoRoot, 'packages', 'alpha', 'package.json'), { name: '@scope/alpha', version: '1.2.4' });
    writeJson(path.join(repoRoot, 'packages', 'beta', 'package.json'), { name: '@scope/beta', version: '1.2.4' });
    const changelogTask = initial.plan.tasks.find((task) => task.task_kind === 'docs-managed-write');
    const changelogContent = changelogTask?.write?.content;
    if (!changelogContent) {
      throw new Error('Expected docs-managed-write release task for changelog.');
    }
    write(path.join(repoRoot, 'docs', 'CHANGELOG.md'), changelogContent);
    run(repoRoot, 'add', 'packages/alpha/package.json', 'packages/beta/package.json', 'docs/CHANGELOG.md');
    run(repoRoot, 'commit', '-m', 'apply release sync once');

    const afterApply = assessReleaseSync(repoRoot, { baseRef: baseSha, mode: 'check' });
    const afterApplyAlphaTask = afterApply.plan.tasks.find((task) => task.task_kind === 'release-package-version' && task.file === 'packages/alpha/package.json');
    expect(afterApplyAlphaTask?.provenance.base_version).toBe('1.2.3');
    expect(afterApplyAlphaTask?.provenance.next_version).toBe('1.2.4');
    expect(afterApply.hasDrift).toBe(false);
    expect(afterApply.drift).toEqual([]);
    expect(afterApply.actionableTasks).toEqual([]);

    const changelogPath = path.join(repoRoot, 'docs', 'CHANGELOG.md');
    const committedChangelog = fs.readFileSync(changelogPath, 'utf8');
    const releaseHeaderMatches = committedChangelog.match(/## 1\.2\.4 - 2026-03-27/g) ?? [];
    expect(releaseHeaderMatches.length).toBeLessThanOrEqual(1);

    const secondSyncCheck = assessReleaseSync(repoRoot, { baseRef: baseSha, mode: 'check' });
    expect(secondSyncCheck.hasDrift).toBe(false);
    const changelogAfterSecondCheck = fs.readFileSync(changelogPath, 'utf8');
    const releaseHeaderMatchesAfterSecondCheck = changelogAfterSecondCheck.match(/## 1\.2\.4 - 2026-03-27/g) ?? [];
    expect(releaseHeaderMatchesAfterSecondCheck.length).toBe(releaseHeaderMatches.length);
  }, GIT_FIXTURE_TEST_TIMEOUT_MS);

  it('passes generated-artifact mode when release-plan file is absent and durable outputs are aligned', () => {
    const { repoRoot, baseSha } = createRepo();
    const featurePath = path.join(repoRoot, 'packages', 'alpha', 'src', 'feature.ts');
    write(featurePath, 'export const value = 1;\n');
    run(repoRoot, 'add', featurePath);

    const initial = assessReleaseSync(repoRoot, { baseRef: baseSha, mode: 'check' });
    writeJson(path.join(repoRoot, 'packages', 'alpha', 'package.json'), { name: '@scope/alpha', version: '1.2.4' });
    writeJson(path.join(repoRoot, 'packages', 'beta', 'package.json'), { name: '@scope/beta', version: '1.2.4' });
    const changelogTask = initial.plan.tasks.find((task) => task.task_kind === 'docs-managed-write');
    if (!changelogTask?.write?.content) {
      throw new Error('Expected changelog task content.');
    }
    write(path.join(repoRoot, 'docs', 'CHANGELOG.md'), changelogTask.write.content);
    const releasePlanPath = path.join(repoRoot, '.playbook', 'release-plan.json');
    if (fs.existsSync(releasePlanPath)) {
      fs.rmSync(releasePlanPath);
    }
    run(repoRoot, 'add', 'packages/alpha/package.json', 'packages/beta/package.json', 'docs/CHANGELOG.md');
    run(repoRoot, 'commit', '-m', 'align durable release outputs');

    const assessed = assessReleaseSync(repoRoot, { baseRef: baseSha, mode: 'check' });
    expect(assessed.hasDrift).toBe(false);
  }, GIT_FIXTURE_TEST_TIMEOUT_MS);

  it('fails generated-artifact mode when versions/changelog are not aligned', () => {
    const { repoRoot, baseSha } = createRepo();
    const featurePath = path.join(repoRoot, 'packages', 'alpha', 'src', 'feature.ts');
    write(featurePath, 'export const value = 1;\n');
    run(repoRoot, 'add', featurePath);

    const releasePlanPath = path.join(repoRoot, '.playbook', 'release-plan.json');
    if (fs.existsSync(releasePlanPath)) {
      fs.rmSync(releasePlanPath);
    }

    const assessed = assessReleaseSync(repoRoot, { baseRef: baseSha, mode: 'check' });
    expect(assessed.hasDrift).toBe(true);
    expect(assessed.governanceFailures.map((failure) => failure.id)).toContain('release.requiredVersionBump.missing');
  }, GIT_FIXTURE_TEST_TIMEOUT_MS);

  // This legacy compatibility check spins a real git-backed fixture and can exceed
  // the default 20s budget on slower hosted runners without indicating product drift.
  it('keeps legacy committed-plan mode backward compatible by ignoring repo copy parity', () => {
    const { repoRoot, baseSha } = createRepo();
    const featurePath = path.join(repoRoot, 'packages', 'alpha', 'src', 'feature.ts');
    write(featurePath, 'export const value = 1;\n');
    run(repoRoot, 'add', featurePath);
    const initial = assessReleaseSync(repoRoot, { baseRef: baseSha, mode: 'check' });

    writeJson(path.join(repoRoot, 'packages', 'alpha', 'package.json'), { name: '@scope/alpha', version: '1.2.4' });
    writeJson(path.join(repoRoot, 'packages', 'beta', 'package.json'), { name: '@scope/beta', version: '1.2.4' });
    const changelogTask = initial.plan.tasks.find((task) => task.task_kind === 'docs-managed-write');
    if (!changelogTask?.write?.content) {
      throw new Error('Expected changelog task content.');
    }
    write(path.join(repoRoot, 'docs', 'CHANGELOG.md'), changelogTask.write.content);
    writeJson(path.join(repoRoot, '.playbook', 'release-plan.json'), { stale: true, reason: 'legacy committed-plan mode test' });
    run(repoRoot, 'add', 'packages/alpha/package.json', 'packages/beta/package.json', 'docs/CHANGELOG.md', '.playbook/release-plan.json');
    run(repoRoot, 'commit', '-m', 'align outputs with legacy plan present');

    const assessed = assessReleaseSync(repoRoot, { baseRef: baseSha, mode: 'check' });
    expect(assessed.hasDrift).toBe(false);
  }, GIT_FIXTURE_TEST_TIMEOUT_MS);
});
