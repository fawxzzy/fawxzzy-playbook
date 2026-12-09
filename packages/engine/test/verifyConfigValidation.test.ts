import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultConfig, type PlaybookConfig } from '../src/config/schema.js';

const loadConfig = vi.fn();
const getChangedFiles = vi.fn();
const getChangedFileStatuses = vi.fn();
const compactPatterns = vi.fn();
const captureMemoryRuntimeEventSafe = vi.fn();
const buildVerifyMemoryEvent = vi.fn(() => ({ type: 'verify' }));
const collectScmContext = vi.fn();

vi.mock('../src/config/load.js', () => ({ loadConfig }));
vi.mock('../src/git/diff.js', () => ({ getChangedFiles, getChangedFileStatuses }));
vi.mock('../src/compaction/compactPatterns.js', () => ({ compactPatterns }));
vi.mock('../src/memory/runtimeEvents.js', () => ({ captureMemoryRuntimeEventSafe, buildVerifyMemoryEvent }));
vi.mock('@zachariahredfield/playbook-core', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  collectScmContext
}));

const tempRoots: string[] = [];

const createTempRepoRoot = (): string => {
  const repoRoot = mkdtempSync(path.join(tmpdir(), 'playbook-verify-config-'));
  tempRoots.push(repoRoot);
  return repoRoot;
};

const configWithRules = (rules: Record<string, unknown>, policyRules: unknown = []): PlaybookConfig => ({
  ...defaultConfig,
  verify: {
    ...defaultConfig.verify,
    policy: { rules: policyRules as string[] },
    rules: { ...defaultConfig.verify.rules, requireNotesOnChanges: [], ...rules } as PlaybookConfig['verify']['rules']
  }
});

afterEach(() => {
  for (const repoRoot of tempRoots.splice(0)) {
    rmSync(repoRoot, { recursive: true, force: true });
  }
  vi.clearAllMocks();
});

describe('verifyRepo rule config validation', () => {
  it('fails verify and names the key when a rule list is an object instead of an array', async () => {
    loadConfig.mockReturnValue({ config: configWithRules({ migrationsAppendOnly: { globs: ['supabase/migrations/**'] } }) });
    collectScmContext.mockReturnValue({ diffBase: { baseRef: 'origin/main', baseSha: 'abc123' } });
    getChangedFiles.mockReturnValue(['supabase/migrations/001.sql']);
    getChangedFileStatuses.mockReturnValue([{ status: 'M', path: 'supabase/migrations/001.sql' }]);

    const { verifyRepo } = await import('../src/verify/index.js');
    const report = verifyRepo(createTempRepoRoot(), { ruleIds: ['migrationsAppendOnly'] });

    expect(report.ok).toBe(false);
    expect(report.failures).toEqual([
      expect.objectContaining({
        id: 'config.invalid',
        message: 'playbook.config.json: verify.rules.migrationsAppendOnly must be an array (got object); rule migrationsAppendOnly cannot run until this is fixed.'
      })
    ]);
  });

  it('reports a wrong-type entry field by its full key and still enforces the valid entries', async () => {
    loadConfig.mockReturnValue({
      config: configWithRules({ migrationsAppendOnly: [{ globs: 'supabase/migrations/**' }, { globs: ['db/**'] }] })
    });
    collectScmContext.mockReturnValue({ diffBase: { baseRef: 'origin/main', baseSha: 'abc123' } });
    getChangedFiles.mockReturnValue(['db/001.sql']);
    getChangedFileStatuses.mockReturnValue([{ status: 'M', path: 'db/001.sql' }]);

    const { verifyRepo } = await import('../src/verify/index.js');
    const report = verifyRepo(createTempRepoRoot(), { ruleIds: ['migrationsAppendOnly'] });

    expect(report.failures.map((failure) => failure.id)).toEqual(['config.invalid', 'migrationsAppendOnly']);
    expect(report.failures[0]?.message).toBe(
      'playbook.config.json: verify.rules.migrationsAppendOnly[0].globs must be an array of strings (got string); rule migrationsAppendOnly cannot run until this is fixed.'
    );
  });

  it('does not report config issues for a rule that the selection excludes', async () => {
    loadConfig.mockReturnValue({ config: configWithRules({ generatedFilesInSync: 'nope' }) });
    collectScmContext.mockReturnValue({ diffBase: { baseRef: 'origin/main', baseSha: 'abc123' } });
    getChangedFiles.mockReturnValue([]);
    getChangedFileStatuses.mockReturnValue([]);

    const { verifyRepo } = await import('../src/verify/index.js');
    const report = verifyRepo(createTempRepoRoot(), { ruleIds: ['migrationsAppendOnly'] });

    expect(report.ok).toBe(true);
    expect(report.failures).toEqual([]);
  });

  it('reports a string policy rule list instead of treating it as a set of characters', async () => {
    loadConfig.mockReturnValue({ config: configWithRules({}, 'protected-doc.governance') });
    collectScmContext.mockReturnValue({ diffBase: { baseRef: 'origin/main', baseSha: 'abc123' } });
    getChangedFiles.mockReturnValue([]);
    getChangedFileStatuses.mockReturnValue([]);

    const { verifyRepo } = await import('../src/verify/index.js');
    const report = verifyRepo(createTempRepoRoot(), { ruleIds: ['migrationsAppendOnly'] });

    expect(report.ok).toBe(false);
    expect(report.failures).toEqual([
      expect.objectContaining({
        id: 'config.invalid',
        message: 'playbook.config.json: verify.policy.rules must be an array of strings (got string); policy mode cannot run until this is fixed.'
      })
    ]);
  });
});

describe('validateVerifyRulesConfig', () => {
  it('fails verify on a verify section shape issue reported by loadConfig, whatever the rule selection', async () => {
    loadConfig.mockReturnValue({
      config: configWithRules({}),
      issues: [{ ruleId: null, key: 'verify.rules', message: 'playbook.config.json: verify.rules must be an object (got string); verify uses the defaults for verify.rules until this is fixed.' }]
    });
    collectScmContext.mockReturnValue({ diffBase: { baseRef: 'origin/main', baseSha: 'abc123' } });
    getChangedFiles.mockReturnValue([]);
    getChangedFileStatuses.mockReturnValue([]);

    const { verifyRepo } = await import('../src/verify/index.js');
    const report = verifyRepo(createTempRepoRoot(), { ruleIds: ['migrationsAppendOnly'] });

    expect(report.ok).toBe(false);
    expect(report.failures).toEqual([
      expect.objectContaining({ id: 'config.invalid', evidence: 'verify.rules', message: expect.stringContaining('verify.rules must be an object (got string)') })
    ]);
  });

  // The CLI checks verify.policy.rules against its full rule registry and used to throw; it now hands the issue to
  // verify so it is fingerprinted, baselined and reported like every other config failure.
  it('reports config issues passed by the caller as config.invalid failures with fingerprints', async () => {
    loadConfig.mockReturnValue({ config: configWithRules({}) });
    collectScmContext.mockReturnValue({ diffBase: { baseRef: 'origin/main', baseSha: 'abc123' } });
    getChangedFiles.mockReturnValue([]);
    getChangedFileStatuses.mockReturnValue([]);

    const { verifyRepo } = await import('../src/verify/index.js');
    const message = 'playbook.config.json: unknown rule id(s) in verify.policy.rules: nope.';
    const report = verifyRepo(createTempRepoRoot(), { ruleIds: ['migrationsAppendOnly'], configIssues: [{ ruleId: null, key: 'verify.policy.rules', message }] });

    expect(report.ok).toBe(false);
    expect(report.failures).toEqual([
      expect.objectContaining({ id: 'config.invalid', evidence: 'verify.policy.rules', message, findingId: expect.any(String) })
    ]);
  });

  it('accepts the default config without issues', async () => {
    const { validateVerifyRulesConfig } = await import('../src/config/validateVerifyRules.js');
    expect(validateVerifyRulesConfig(defaultConfig)).toEqual({ config: defaultConfig, issues: [] });
  });

  it('flags a missing required entry field and a null rule list, and drops them from the runnable config', async () => {
    const { validateVerifyRulesConfig } = await import('../src/config/validateVerifyRules.js');
    const result = validateVerifyRulesConfig(configWithRules({
      requireNotesOnChanges: [{ whenChanged: ['src/**'] }],
      requireTestRegistration: null
    }));

    expect(result.issues).toEqual([
      {
        ruleId: 'requireNotesOnChanges',
        key: 'verify.rules.requireNotesOnChanges[0].mustTouch',
        message: 'playbook.config.json: verify.rules.requireNotesOnChanges[0].mustTouch must be an array of strings (got undefined); rule requireNotesOnChanges cannot run until this is fixed.'
      },
      {
        ruleId: 'requireTestRegistration',
        key: 'verify.rules.requireTestRegistration',
        message: 'playbook.config.json: verify.rules.requireTestRegistration must be an array (got null); rule requireTestRegistration cannot run until this is fixed.'
      }
    ]);
    expect(result.config.verify.rules.requireNotesOnChanges).toEqual([]);
    expect(result.config.verify.rules.requireTestRegistration).toEqual([]);
  });

  it('accepts optional fields when absent and flags them when present with the wrong type', async () => {
    const { validateVerifyRulesConfig } = await import('../src/config/validateVerifyRules.js');
    const result = validateVerifyRulesConfig(configWithRules({
      generatedFilesInSync: [{ inputs: ['a/**'], outputs: ['b/**'] }, { inputs: ['c/**'], outputs: ['d/**'], regenerate: 42 }],
      requireTestRegistration: [{ tests: ['**/*.test.ts'], registries: ['ci.yml'], covered: 'x/**' }]
    }));

    expect(result.issues.map((issue) => issue.key)).toEqual([
      'verify.rules.generatedFilesInSync[1].regenerate',
      'verify.rules.requireTestRegistration[0].covered'
    ]);
    expect(result.config.verify.rules.generatedFilesInSync).toEqual([{ inputs: ['a/**'], outputs: ['b/**'] }]);
    expect(result.config.verify.rules.requireTestRegistration).toEqual([]);
  });
});
