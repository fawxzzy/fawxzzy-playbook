import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExitCode } from '../lib/cliContract.js';
import type { VerifyRule } from '../lib/loadVerifyRules.js';

const verifyRepo = vi.fn();
const loadConfig = vi.fn();
const formatHuman = vi.fn();
const loadVerifyRules = vi.fn<() => Promise<VerifyRule[]>>();
const getLatestMutableRun = vi.fn();
const createExecutionIntent = vi.fn();
const createExecutionRun = vi.fn();
const appendExecutionStep = vi.fn();
const executionRunPath = vi.fn();
const attachSessionRunState = vi.fn();
const completeExecutionRun = vi.fn();
const appendCommandExecutionQualityRecord = vi.fn();
const recordCommandExecution = vi.fn();
const safeRecordRepositoryEvent = vi.fn((callback: () => void) => callback());
const recordCommandQuality = vi.fn();
const resolveLocalVerificationCommand = vi.fn();
const runLocalVerification = vi.fn();
const VERIFY_PHASE_RULES = { preflight: ['release.version-governance'] } as const;

vi.mock('@zachariahredfield/playbook-engine', () => ({ verifyRepo, loadConfig, formatHuman, getLatestMutableRun, createExecutionIntent, createExecutionRun, appendExecutionStep, completeExecutionRun, executionRunPath, attachSessionRunState, appendCommandExecutionQualityRecord, safeRecordRepositoryEvent, recordCommandExecution, recordCommandQuality, resolveLocalVerificationCommand, runLocalVerification, VERIFY_PHASE_RULES }));
const loadRuleListing = vi.fn(async () => [
  { id: 'requireNotesOnChanges', description: 'require notes updates', source: 'core' },
  { id: 'release.version-governance', description: 'release governance', source: 'core' }
]);
vi.mock('../lib/loadVerifyRules.js', () => ({ loadVerifyRules, loadRuleListing }));

describe('runVerify policy mode', () => {
  beforeEach(() => {
    verifyRepo.mockReset();
    loadConfig.mockReset();
    formatHuman.mockReset();
    loadVerifyRules.mockReset();
    getLatestMutableRun.mockReset();
    createExecutionIntent.mockReset();
    createExecutionRun.mockReset();
    appendExecutionStep.mockReset();
    executionRunPath.mockReset();
    attachSessionRunState.mockReset();
    completeExecutionRun.mockReset();
    resolveLocalVerificationCommand.mockReset();
    runLocalVerification.mockReset();
    formatHuman.mockReturnValue('human report');
    loadConfig.mockReturnValue({ config: { verify: { policy: { rules: [] } } } });
    getLatestMutableRun.mockReturnValue({ id: 'run-test', steps: [] });
    appendExecutionStep.mockReturnValue({ id: 'run-test', steps: [] });
    resolveLocalVerificationCommand.mockReturnValue(null);
    loadVerifyRules.mockResolvedValue([
      {
        id: 'requireNotesOnChanges',
        description: 'require notes updates',
        check: ({ failure }) => failure.id === 'requireNotesOnChanges',
        policy: { id: 'requireNotesOnChanges' },
        remediation: ['update notes']
      },
      {
        id: 'notes.empty',
        description: 'notes should not be empty',
        check: ({ failure }) => failure.id === 'notes.empty',
        policy: { id: 'notes.empty' }
      }
    ]);
  });

  it('emits a local verification receipt in local-only mode', async () => {
    const { runVerify } = await import('./verify.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    loadConfig.mockReturnValue({
      config: {
        verify: {
          policy: { rules: [] },
          local: { enabled: true, scriptName: 'verify:local', fallbackScriptName: null, command: null }
        }
      }
    });
    runLocalVerification.mockReturnValue({
      receiptPath: '.playbook/local-verification-receipt.json',
      receiptLogPath: '.playbook/local-verification-receipts.json',
      receipt: {
        provider: { kind: 'none', remote_name: null, remote_url: null, remote_configured: false, optional: true, status_authority: 'not-applicable' },
        workflow: {
          verification: { state: 'passed', status_authority: 'local-receipt', receipt_path: '.playbook/local-verification-receipt.json', summary: 'local receipt truth' },
          publishing: { state: 'not-configured', status_authority: 'not-applicable', summary: 'publishing optional' },
          deployment: { state: 'not-observed', status_authority: 'handoff-record', summary: 'deployment separate' }
        },
        local_verification: {
          configured: true,
          status: 'passed',
          command: { source: 'package.json#scripts.verify:local', package_manager: 'pnpm', command: 'pnpm run verify:local' }
        },
        summary: 'Local verification passed.'
      }
    });

    const exitCode = await runVerify('/repo', { format: 'json', ci: true, quiet: true, explain: false, policy: false, localOnly: true });

    expect(exitCode).toBe(ExitCode.Success);
    expect(verifyRepo).not.toHaveBeenCalled();
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.verificationMode).toBe('local-only');
    expect(payload.workflow).toMatchObject({
      verification: { state: 'passed' },
      publishing: { state: 'not-configured' },
      deployment: { state: 'not-observed' }
    });
    expect(payload.localVerification).toMatchObject({
      status: 'passed',
      receiptPath: '.playbook/local-verification-receipt.json'
    });

    logSpy.mockRestore();
  });

  it('fails combined mode when the local verification gate fails', async () => {
    const { runVerify } = await import('./verify.js');

    verifyRepo.mockReturnValue({
      ok: true,
      summary: { failures: 0, warnings: 0 },
      failures: [],
      warnings: []
    });
    loadConfig.mockReturnValue({
      config: {
        verify: {
          policy: { rules: [] },
          local: { enabled: true, scriptName: 'verify:local', fallbackScriptName: null, command: null }
        }
      }
    });
    runLocalVerification.mockReturnValue({
      receiptPath: '.playbook/local-verification-receipt.json',
      receiptLogPath: '.playbook/local-verification-receipts.json',
      receipt: {
        provider: { kind: 'github', remote_name: 'origin', remote_url: 'https://github.com/example/repo', remote_configured: true, optional: true, status_authority: 'provider-status' },
        workflow: {
          verification: { state: 'failed', status_authority: 'local-receipt', receipt_path: '.playbook/local-verification-receipt.json', summary: 'local receipt truth' },
          publishing: { state: 'not-observed', status_authority: 'provider-status', summary: 'publishing optional' },
          deployment: { state: 'not-observed', status_authority: 'handoff-record', summary: 'deployment separate' }
        },
        local_verification: {
          configured: true,
          status: 'failed',
          command: { source: 'package.json#scripts.verify:local', package_manager: 'pnpm', command: 'pnpm run verify:local' }
        },
        summary: 'Local verification failed.'
      }
    });

    const exitCode = await runVerify('/repo', { format: 'json', ci: true, quiet: true, explain: false, policy: false, local: true });

    expect(exitCode).toBe(ExitCode.PolicyFailure);
  });



  it('prints help without invoking verify engine', async () => {
    const { runVerify } = await import('./verify.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const exitCode = await runVerify('/repo', { format: 'text', ci: false, quiet: false, explain: false, policy: false, help: true });

    expect(exitCode).toBe(ExitCode.Success);
    expect(verifyRepo).not.toHaveBeenCalled();
    expect(logSpy.mock.calls.flat().join('\n')).toContain('Usage: playbook verify [options]');
    expect(logSpy.mock.calls.flat().join('\n')).toContain('--format <text|json|sarif> Output format');

    logSpy.mockRestore();
  });

  it('returns policy failure when configured policy rule is violated', async () => {
    const { runVerify } = await import('./verify.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    verifyRepo.mockReturnValue({
      ok: false,
      summary: { failures: 1, warnings: 0 },
      failures: [{ id: 'requireNotesOnChanges', message: 'notes file not updated', fix: 'add notes' }],
      warnings: []
    });
    loadConfig.mockReturnValue({ config: { verify: { policy: { rules: ['requireNotesOnChanges'] } } } });

    const exitCode = await runVerify('/repo', { format: 'json', ci: true, quiet: true, explain: false, policy: true });

    expect(exitCode).toBe(ExitCode.PolicyFailure);
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.ok).toBe(false);
    expect(payload.policyViolations).toEqual([
      {
        policyId: 'requireNotesOnChanges',
        ruleId: 'requireNotesOnChanges',
        message: 'notes file not updated',
        remediation: ['update notes']
      }
    ]);

    logSpy.mockRestore();
  });

  it('keeps non-policy failures informational in policy mode', async () => {
    const { runVerify } = await import('./verify.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    verifyRepo.mockReturnValue({
      ok: false,
      summary: { failures: 2, warnings: 0 },
      failures: [
        { id: 'requireNotesOnChanges', message: 'notes file not updated', fix: 'add notes' },
        { id: 'notes.empty', message: 'notes file is empty' }
      ],
      warnings: []
    });
    loadConfig.mockReturnValue({ config: { verify: { policy: { rules: ['requireNotesOnChanges'] } } } });

    const exitCode = await runVerify('/repo', { format: 'json', ci: true, quiet: true, explain: false, policy: true });

    expect(exitCode).toBe(ExitCode.PolicyFailure);
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.findings).toEqual([
      expect.objectContaining({ id: 'verify.rule.requireNotesOnChanges', level: 'error' }),
      expect.objectContaining({ id: 'verify.rule.notes.empty', level: 'info' })
    ]);

    logSpy.mockRestore();
  });

  // The unknown-id check threw (exit 1, no JSON, SARIF or --out); it is a config failure like any other (exit 3).
  it('reports an unknown rule id in verify.policy.rules as config.invalid through the normal output, naming it and the valid ids', async () => {
    const { runVerify } = await import('./verify.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    // The engine turns caller config issues into config.invalid failures (covered in the engine tests).
    verifyRepo.mockImplementation((_cwd: string, options: { configIssues?: Array<{ key: string; message: string }> }) => {
      const failures = (options.configIssues ?? []).map((issue) => ({ id: 'config.invalid', message: issue.message, evidence: issue.key }));
      return { ok: failures.length === 0, summary: { failures: failures.length, warnings: 0 }, failures, warnings: [] };
    });
    loadConfig.mockReturnValue({ config: { verify: { policy: { rules: ['requireNotesOnChange', 'notes.empty'] } } } });
    const message = 'playbook.config.json: unknown rule id(s) in verify.policy.rules: requireNotesOnChange. Valid rule ids: notes.empty, release.version-governance, requireNotesOnChanges.';

    const exitCode = await runVerify('/repo', { format: 'json', ci: true, quiet: true, explain: false, policy: true });

    expect(exitCode).toBe(ExitCode.PolicyFailure);
    expect(verifyRepo).toHaveBeenCalledWith('/repo', expect.objectContaining({ configIssues: [{ ruleId: null, key: 'verify.policy.rules', message }] }));
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.ok).toBe(false);
    // A config failure gates policy mode, so it is an error finding, not info.
    expect(payload.findings).toEqual([expect.objectContaining({ id: 'verify.rule.config.invalid', level: 'error', message })]);

    logSpy.mockClear();
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-verify-unknown-policy-'));
    const outFile = path.join(outDir, 'verify.sarif');
    const sarifExit = await runVerify('/repo', { format: 'sarif', ci: true, quiet: true, explain: false, policy: true, outFile });
    expect(sarifExit).toBe(ExitCode.PolicyFailure);
    const sarif = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    expect(sarif.runs[0].results).toEqual([expect.objectContaining({ ruleId: 'config.invalid', level: 'error' })]);
    fs.rmSync(outDir, { recursive: true, force: true });

    logSpy.mockRestore();
  });

  it('accepts registered rule ids and guidance policy ids in verify.policy.rules', async () => {
    const { runVerify } = await import('./verify.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    verifyRepo.mockReturnValue({ ok: true, summary: { failures: 0, warnings: 0 }, failures: [], warnings: [] });
    loadConfig.mockReturnValue({ config: { verify: { policy: { rules: ['release.version-governance', 'notes.empty'] } } } });

    const exitCode = await runVerify('/repo', { format: 'json', ci: true, quiet: true, explain: false, policy: true });

    expect(exitCode).toBe(ExitCode.Success);
    // release.version-governance is registered but no guidance rule hooks it, so listing it gates nothing: warned, not rejected.
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.findings).toEqual([
      expect.objectContaining({
        id: 'verify.warning.verify.policy.rules.no-hook',
        message: 'playbook.config.json: verify.policy.rules lists rule id(s) with no policy hook, which gate nothing: release.version-governance. Policy ids that gate: notes.empty, requireNotesOnChanges.'
      })
    ]);
    logSpy.mockRestore();
  });

  it('adds no policy warning when every listed id has a policy hook', async () => {
    const { runVerify } = await import('./verify.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    verifyRepo.mockReturnValue({ ok: true, summary: { failures: 0, warnings: 0 }, failures: [], warnings: [] });
    loadConfig.mockReturnValue({ config: { verify: { policy: { rules: ['requireNotesOnChanges', 'notes.empty'] } } } });

    expect(await runVerify('/repo', { format: 'json', ci: true, quiet: true, explain: false, policy: true })).toBe(ExitCode.Success);
    expect(JSON.parse(String(logSpy.mock.calls[0]?.[0])).findings).toEqual([]);
    logSpy.mockRestore();
  });

  it('fails policy mode on an invalid config instead of passing with a string policy rule list', async () => {
    const { runVerify } = await import('./verify.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    verifyRepo.mockReturnValue({
      ok: false,
      summary: { failures: 1, warnings: 0 },
      failures: [{ id: 'config.invalid', message: 'playbook.config.json: verify.policy.rules must be an array of strings (got string); policy mode cannot run until this is fixed.' }],
      warnings: []
    });
    loadConfig.mockReturnValue({ config: { verify: { policy: { rules: 'requireNotesOnChanges' } } } });

    const exitCode = await runVerify('/repo', { format: 'json', ci: true, quiet: true, explain: false, policy: true });

    expect(exitCode).toBe(ExitCode.PolicyFailure);
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.ok).toBe(false);
    expect(payload.policyViolations).toEqual([]);

    logSpy.mockRestore();
  });

  it('passes phase and rule selection through to the verify engine and result payload', async () => {
    const { runVerify } = await import('./verify.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    verifyRepo.mockReturnValue({
      ok: true,
      summary: { failures: 0, warnings: 0, phase: 'preflight', ruleIds: ['release.version-governance'] },
      failures: [],
      warnings: []
    });

    const exitCode = await runVerify('/repo', {
      format: 'json',
      ci: true,
      quiet: true,
      explain: false,
      policy: false,
      phase: 'preflight',
      ruleIds: ['release.version-governance']
    });

    expect(exitCode).toBe(ExitCode.Success);
    expect(verifyRepo).toHaveBeenCalledWith('/repo', { phase: 'preflight', ruleIds: ['release.version-governance'] });
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.phase).toBe('preflight');
    expect(payload.selectedRules).toEqual(['release.version-governance']);

    logSpy.mockRestore();
  });

  it('passes baseline selection through to the verify engine and exposes finding state', async () => {
    const { runVerify } = await import('./verify.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    verifyRepo.mockReturnValue({
      ok: true,
      summary: { failures: 0, warnings: 0, baselineRef: 'main' },
      failures: [],
      warnings: [],
      findingState: {
        artifactPath: '/repo/.playbook/finding-state.json',
        baselineRef: 'main',
        summary: { total: 1, new: 1, existing: 0, resolved: 0, ignored: 0 },
        findings: [
          {
            findingId: 'verify.finding:abc',
            ruleId: 'release.version-governance',
            normalizedLocation: 'release version governance',
            evidenceHash: 'hash',
            state: 'new',
            firstSeenAt: '2026-05-04T00:00:00.000Z',
            lastSeenAt: '2026-05-04T00:00:00.000Z',
            evidenceRefs: ['release version governance']
          }
        ],
        resolved: []
      }
    });

    const exitCode = await runVerify('/repo', {
      format: 'json',
      ci: true,
      quiet: true,
      explain: false,
      policy: false,
      baseline: 'main'
    });

    expect(exitCode).toBe(ExitCode.Success);
    expect(verifyRepo).toHaveBeenCalledWith('/repo', { baselineRef: 'main' });
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.findingState).toMatchObject({
      artifactPath: '/repo/.playbook/finding-state.json',
      baselineRef: 'main',
      summary: { new: 1, existing: 0, resolved: 0, ignored: 0 }
    });

    logSpy.mockRestore();
  });

  it('fails clearly for unsupported verify phases', async () => {
    const { runVerify } = await import('./verify.js');

    await expect(runVerify('/repo', {
      format: 'json',
      ci: true,
      quiet: true,
      explain: false,
      policy: false,
      phase: 'unknown' as never
    })).rejects.toThrow('playbook verify: unsupported phase "unknown". Supported phases: preflight.');

    expect(verifyRepo).not.toHaveBeenCalled();
  });

  it('writes deterministic json artifacts with --out while keeping stdout JSON parseable', async () => {
    const { runVerify } = await import('./verify.js');
    const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-verify-out-'));
    const outputPath = path.join(repoDir, '.playbook', 'findings.json');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    verifyRepo.mockReturnValue({
      ok: false,
      summary: { failures: 1, warnings: 0 },
      failures: [{ id: 'requireNotesOnChanges', message: 'notes file not updated', fix: 'add notes' }],
      warnings: []
    });

    const exitCode = await runVerify(repoDir, {
      format: 'json',
      ci: true,
      quiet: true,
      explain: false,
      policy: false,
      outFile: outputPath
    });

    expect(exitCode).toBe(ExitCode.PolicyFailure);
    const stdoutPayload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    const artifactPayload = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
    expect(artifactPayload.data).toEqual(stdoutPayload);
    expect(typeof artifactPayload.checksum).toBe('string');
    expect(artifactPayload.version).toBe(1);

    const contaminated = `pnpm header\n${fs.readFileSync(outputPath, 'utf8')}`;
    expect(() => JSON.parse(contaminated)).toThrow();

    logSpy.mockRestore();
  });

  it('renders SARIF with stable fingerprints when requested', async () => {
    const { runVerify } = await import('./verify.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    verifyRepo.mockReturnValue({
      ok: false,
      summary: { failures: 1, warnings: 1, baselineRef: 'main' },
      failures: [{
        id: 'requireNotesOnChanges',
        message: 'notes file not updated',
        evidence: 'docs/PLAYBOOK_NOTES.md:12:1',
        findingId: 'verify.finding:abc',
        normalizedLocation: 'docs/PLAYBOOK_NOTES.md:12:1',
        evidenceHash: 'hash-abc',
        baselineRef: 'main',
        state: 'existing'
      }],
      warnings: [{
        id: 'config-missing',
        message: 'config missing',
        findingId: 'verify.finding:def',
        normalizedLocation: 'playbook.config.json',
        evidenceHash: 'hash-def',
        baselineRef: 'main'
      }]
    });

    const exitCode = await runVerify('/repo', {
      format: 'sarif',
      ci: true,
      quiet: true,
      explain: false,
      policy: false
    });

    expect(exitCode).toBe(ExitCode.PolicyFailure);
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.version).toBe('2.1.0');
    expect(payload.runs[0].tool.driver.name).toBe('Playbook Verify');
    expect(payload.runs[0].results).toEqual([
      expect.objectContaining({
        ruleId: 'requireNotesOnChanges',
        level: 'error',
        partialFingerprints: expect.objectContaining({
          playbookFindingId: 'verify.finding:abc',
          playbookEvidenceHash: 'hash-abc',
          playbookBaselineRef: 'main'
        })
      }),
      expect.objectContaining({
        ruleId: 'config-missing',
        level: 'warning',
        partialFingerprints: expect.objectContaining({
          playbookFindingId: 'verify.finding:def'
        })
      })
    ]);

    logSpy.mockRestore();
  });
});

describe('runVerify text next actions', () => {
  beforeEach(() => {
    verifyRepo.mockReset();
    loadConfig.mockReset();
    formatHuman.mockReset();
    loadVerifyRules.mockReset();
    getLatestMutableRun.mockReset();
    createExecutionIntent.mockReset();
    createExecutionRun.mockReset();
    appendExecutionStep.mockReset();
    executionRunPath.mockReset();
    attachSessionRunState.mockReset();
    completeExecutionRun.mockReset();
    resolveLocalVerificationCommand.mockReset();
    runLocalVerification.mockReset();
    formatHuman.mockReturnValue('human report');
    loadConfig.mockReturnValue({ config: { verify: { policy: { rules: [] } } } });
    getLatestMutableRun.mockReturnValue({ id: 'run-test', steps: [] });
    appendExecutionStep.mockReturnValue({ id: 'run-test', steps: [] });
    resolveLocalVerificationCommand.mockReturnValue(null);
    loadVerifyRules.mockResolvedValue([
      {
        id: 'release.version-governance',
        description: 'release governance',
        check: ({ failure }) => failure.id.startsWith('release.'),
        remediation: ['run release plan', 'apply release tasks']
      }
    ]);
  });

  it('prints compact next actions in ci text mode on failure', async () => {
    const { runVerify } = await import('./verify.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    verifyRepo.mockReturnValue({
      ok: false,
      summary: { failures: 1, warnings: 0 },
      failures: [{ id: 'release.requiredVersionBump.missing', message: 'missing version bump' }],
      warnings: []
    });

    const exitCode = await runVerify('/repo', { format: 'text', ci: true, quiet: false, explain: false, policy: false });

    expect(exitCode).toBe(ExitCode.PolicyFailure);
    expect(logSpy.mock.calls.map((call) => String(call[0]))).toEqual([
      'playbook verify: FAIL',
      'Next actions:',
      '- run release plan',
      '- apply release tasks'
    ]);

    logSpy.mockRestore();
  });
});
