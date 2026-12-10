import fs from 'node:fs';
import path from 'node:path';
import * as engine from '@zachariahredfield/playbook-engine';
import { buildResult, emitResult, ExitCode } from '../lib/cliContract.js';
import { emitJsonOutput, writeRequestedJsonArtifact } from '../lib/jsonArtifact.js';
import { printCommandHelp } from '../lib/commandSurface.js';
import { loadRuleListing, loadVerifyRules } from '../lib/loadVerifyRules.js';
import { createCommandQualityTracker } from '../lib/commandQuality.js';

export type VerifyReport = {
  ok: boolean;
  summary: {
    failures: number;
    warnings: number;
    baseRef?: string;
    baseSha?: string;
    baselineRef?: string;
    phase?: string;
    ruleIds?: string[];
  };
  failures: Array<{ id: string; message: string; evidence?: string; fix?: string; findingId?: string; normalizedLocation?: string; evidenceHash?: string; baselineRef?: string; state?: 'new' | 'existing' | 'ignored' | 'resolved' }>;
  warnings: Array<{ id: string; message: string; evidence?: string; findingId?: string; normalizedLocation?: string; evidenceHash?: string; baselineRef?: string; state?: 'new' | 'existing' | 'ignored' | 'resolved' }>;
  findingState?: {
    artifactPath: string;
    baselineRef: string;
    summary: {
      total: number;
      new: number;
      existing: number;
      resolved: number;
      ignored: number;
    };
    findings: Array<{
      findingId: string;
      ruleId: string;
      normalizedLocation: string;
      evidenceHash: string;
      state: 'new' | 'existing' | 'ignored';
      firstSeenAt: string;
      lastSeenAt: string;
      evidenceRefs: string[];
    }>;
    resolved: Array<{
      findingId: string;
      ruleId: string;
      normalizedLocation: string;
      evidenceHash: string;
      state: 'resolved';
      firstSeenAt: string;
      lastSeenAt: string;
      evidenceRefs: string[];
    }>;
  };
};
type VerifyFailure = VerifyReport['failures'][number];
type VerifyWarning = VerifyReport['warnings'][number];
type PolicyEvaluation = {
  failureId: string;
  policyId: string;
  ruleId: string;
  message: string;
  remediation?: string[];
};

type VerifyPhase = 'preflight';
const VERIFY_PHASE_RULES = { preflight: ['release.version-governance'] } as const;

type VerifyRunOptions = {
  format: 'text' | 'json' | 'sarif';
  ci: boolean;
  quiet: boolean;
  explain: boolean;
  policy: boolean;
  local?: boolean;
  localOnly?: boolean;
  baseline?: string;
  outFile?: string;
  runId?: string;
  help?: boolean;
  phase?: VerifyPhase;
  ruleIds?: string[];
};

type SarifResult = {
  ruleId: string;
  level: 'error' | 'warning' | 'note';
  message: string;
  evidence?: string;
  explanation?: string;
  remediation?: string[];
  findingId?: string;
  normalizedLocation?: string;
  evidenceHash?: string;
  baselineRef?: string;
  state?: 'new' | 'existing' | 'ignored' | 'resolved';
};

const resolveFailureGuidance = (
  verifyRules: Awaited<ReturnType<typeof loadVerifyRules>>,
  failure: VerifyFailure
): { explanation?: string; remediation?: string[] } => {
  const rule = verifyRules.find((candidate) => candidate.check({ failure }));
  return {
    explanation: rule?.explanation,
    remediation: rule?.remediation ?? (failure.fix ? [failure.fix] : undefined)
  };
};

const collectNextActions = (report: VerifyReport, verifyRules: Awaited<ReturnType<typeof loadVerifyRules>>): string[] => {
  const actions = report.failures
    .flatMap((failure: VerifyFailure) => resolveFailureGuidance(verifyRules, failure).remediation ?? (failure.fix ? [failure.fix] : []))
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  return [...new Set(actions)].slice(0, 4);
};

const printCompactNextActions = (actions: string[]): void => {
  if (actions.length === 0) {
    return;
  }

  console.log('Next actions:');
  for (const action of actions) {
    console.log(`- ${action}`);
  }
};

const parseRuleIds = (ruleIds: string[] | undefined): string[] | undefined => {
  const normalized = [...new Set((ruleIds ?? []).flatMap((entry) => entry.split(',')).map((entry) => entry.trim()).filter((entry) => entry.length > 0))];
  return normalized.length > 0 ? normalized : undefined;
};

const PATH_LOCATION_PATTERN = /^(?<uri>(?:[A-Za-z]:)?(?:\.{1,2}\/|\/)?[^:*?"<>|\r\n]+?\.[A-Za-z0-9._-]+)(?::(?<line>\d+))?(?::(?<column>\d+))?$/;

const parseSarifLocation = (candidate: string | undefined): {
  uri: string;
  startLine?: number;
  startColumn?: number;
} | null => {
  if (!candidate) {
    return null;
  }

  const normalized = candidate.trim().replace(/\\/g, '/');
  if (!normalized || normalized.includes('\n') || normalized.includes(',') || normalized.includes('`') || normalized.includes('{') || normalized.includes('[')) {
    return null;
  }

  const match = PATH_LOCATION_PATTERN.exec(normalized);
  if (!match?.groups?.uri) {
    return null;
  }

  const startLine = match.groups.line ? Number(match.groups.line) : undefined;
  const startColumn = match.groups.column ? Number(match.groups.column) : undefined;
  return {
    uri: match.groups.uri,
    ...(Number.isFinite(startLine) ? { startLine } : {}),
    ...(Number.isFinite(startColumn) ? { startColumn } : {})
  };
};

const writeStructuredOutput = (outFile: string, payload: unknown): void => {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
};

const buildSarifLog = (
  results: SarifResult[],
  summary: VerifyReport['summary']
): Record<string, unknown> => {
  const sarifRules = [...new Map(results.map((result) => [result.ruleId, result])).values()].map((result) => {
    const helpParts = [
      result.explanation?.trim(),
      result.remediation && result.remediation.length > 0
        ? `Remediation:\n${result.remediation.map((step) => `- ${step}`).join('\n')}`
        : null
    ].filter((entry): entry is string => Boolean(entry && entry.length > 0));

    return {
      id: result.ruleId,
      shortDescription: { text: result.message },
      ...(helpParts.length > 0 ? { help: { text: helpParts.join('\n\n') } } : {})
    };
  });

  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'Playbook Verify',
            rules: sarifRules
          }
        },
        properties: {
          summary: {
            failures: summary.failures,
            warnings: summary.warnings,
            ...(summary.baseRef ? { baseRef: summary.baseRef } : {}),
            ...(summary.baseSha ? { baseSha: summary.baseSha } : {}),
            ...(summary.baselineRef ? { baselineRef: summary.baselineRef } : {}),
            ...(summary.phase ? { phase: summary.phase } : {}),
            ...(summary.ruleIds ? { ruleIds: summary.ruleIds } : {})
          }
        },
        results: results.map((result) => {
          const location = parseSarifLocation(result.normalizedLocation ?? result.evidence);
          return {
            ruleId: result.ruleId,
            level: result.level,
            message: { text: result.message },
            ...(location ? {
              locations: [
                {
                  physicalLocation: {
                    artifactLocation: { uri: location.uri },
                    ...(location.startLine || location.startColumn ? {
                      region: {
                        ...(location.startLine ? { startLine: location.startLine } : {}),
                        ...(location.startColumn ? { startColumn: location.startColumn } : {})
                      }
                    } : {})
                  }
                }
              ]
            } : {}),
            ...(result.findingId || result.evidenceHash || result.normalizedLocation || result.baselineRef ? {
              partialFingerprints: {
                ...(result.findingId ? { playbookFindingId: result.findingId } : {}),
                ...(result.evidenceHash ? { playbookEvidenceHash: result.evidenceHash } : {}),
                ...(result.normalizedLocation ? { playbookNormalizedLocation: result.normalizedLocation } : {}),
                ...(result.baselineRef ? { playbookBaselineRef: result.baselineRef } : {})
              }
            } : {}),
            properties: {
              ...(result.evidence ? { evidence: result.evidence } : {}),
              ...(result.explanation ? { explanation: result.explanation } : {}),
              ...(result.remediation ? { remediation: result.remediation } : {}),
              ...(result.findingId ? { findingId: result.findingId } : {}),
              ...(result.normalizedLocation ? { normalizedLocation: result.normalizedLocation } : {}),
              ...(result.evidenceHash ? { evidenceHash: result.evidenceHash } : {}),
              ...(result.baselineRef ? { baselineRef: result.baselineRef } : {}),
              ...(result.state ? { state: result.state } : {})
            }
          };
        })
      }
    ]
  };
};

const validateVerifyOptions = (options: VerifyRunOptions): void => {
  if (options.local && options.localOnly) {
    throw new Error('playbook verify: --local and --local-only cannot be used together.');
  }
  if (options.localOnly && options.policy) {
    throw new Error('playbook verify: --local-only cannot be combined with --policy because policy mode requires governance evaluation.');
  }
  if (options.localOnly && options.phase) {
    throw new Error('playbook verify: --local-only cannot be combined with --phase because phase selection applies to governance evaluation only.');
  }
  if (options.localOnly && options.ruleIds && options.ruleIds.length > 0) {
    throw new Error('playbook verify: --local-only cannot be combined with --rule because rule selection applies to governance evaluation only.');
  }
  if (options.phase && !(options.phase in VERIFY_PHASE_RULES)) {
    const supported = Object.keys(VERIFY_PHASE_RULES).sort().join(', ');
    throw new Error(`playbook verify: unsupported phase "${options.phase}". Supported phases: ${supported}.`);
  }
};

export const collectVerifyReport = async (
  cwd: string,
  options: { baselineRef?: string; phase?: VerifyPhase; ruleIds?: string[]; configIssues?: Array<{ ruleId: null; key: string; message: string }> } = {}
): Promise<VerifyReport> => (
  engine.verifyRepo(cwd, options) as VerifyReport
);

type PolicyConfigIssue = { ruleId: null; key: string; message: string };

// A typo'd policy id used to be accepted and never gate anything. Valid ids: every registered verify rule
// (engine core, CLI guidance, plugins) plus the policy ids that guidance rules declare. An unknown id is a
// config issue the engine reports as config.invalid (exit 3, normal JSON/SARIF/--out), not a thrown error.
const findUnknownPolicyRuleIds = async (
  cwd: string,
  configuredRules: unknown,
  verifyRules: Awaited<ReturnType<typeof loadVerifyRules>>
): Promise<PolicyConfigIssue[]> => {
  // A non-array list is reported by the engine as config.invalid.
  if (!Array.isArray(configuredRules) || configuredRules.length === 0) {
    return [];
  }
  const validIds = new Set<string>((await loadRuleListing(cwd)).map((rule) => rule.id));
  for (const rule of verifyRules) {
    if (rule.policy?.id) validIds.add(rule.policy.id);
  }
  const unknownIds = [...new Set(configuredRules.filter((id): id is string => typeof id === 'string' && !validIds.has(id)))];
  if (unknownIds.length === 0) {
    return [];
  }
  const sortedValid = [...validIds].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  return [{
    ruleId: null,
    key: 'verify.policy.rules',
    message: `playbook.config.json: unknown rule id(s) in verify.policy.rules: ${unknownIds.join(', ')}. Valid rule ids: ${sortedValid.join(', ')}.`
  }];
};

// A registered rule id with no policy hook (no guidance rule declares it as `policy.id`) is accepted in
// verify.policy.rules but can never gate anything. Rejecting it would break configs that list every rule, so it
// is a warning that names the ids and the ones that do gate, never a silent no-op.
export const POLICY_NO_HOOK_WARNING_ID = 'verify.policy.rules.no-hook';
const findHooklessPolicyRuleIds = (
  configuredRules: unknown,
  verifyRules: Awaited<ReturnType<typeof loadVerifyRules>>,
  unknownIssues: PolicyConfigIssue[]
): VerifyWarning | undefined => {
  if (!Array.isArray(configuredRules) || unknownIssues.length > 0) return undefined;
  const hookIds = new Set<string>(verifyRules.flatMap((rule) => (rule.policy?.id ? [rule.policy.id] : [])));
  const hookless = [...new Set(configuredRules.filter((id): id is string => typeof id === 'string' && !hookIds.has(id)))];
  if (hookless.length === 0) return undefined;
  const gating = [...hookIds].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  return {
    id: POLICY_NO_HOOK_WARNING_ID,
    message: `playbook.config.json: verify.policy.rules lists rule id(s) with no policy hook, which gate nothing: ${hookless.join(', ')}. Policy ids that gate: ${gating.join(', ') || 'none'}.`,
    evidence: 'verify.policy.rules'
  };
};

const resolveRunId = (cwd: string, requestedRunId: string | undefined): string => {
  if (requestedRunId) {
    return requestedRunId;
  }

  const latest = engine.getLatestMutableRun ? engine.getLatestMutableRun(cwd) : null;
  if (latest) {
    return latest.id;
  }

  const intent = engine.createExecutionIntent('verify repository governance', ['repository'], ['deterministic-cli-only-writes'], 'user');
  return engine.createExecutionRun(cwd, intent).id;
};

export const runVerify = async (cwd: string, options: VerifyRunOptions): Promise<number> => {
  if (options.help) {
    printCommandHelp({
      usage: 'playbook verify [options]',
      description: 'Verify repository governance rules and optional policy gating.',
      options: [
        '--phase <name>             Run a named low-cost verify subset (currently: preflight)',
        '--baseline <ref>           Evaluate findings against a baseline ref and persist finding state',
        '--rule <id>                Restrict verify to one or more rule ids (repeatable or comma-separated)',
        '--policy                   Enable policy mode for configured policy rules',
        '--local                    Run repo-defined local verification in addition to governance checks',
        '--local-only               Run only repo-defined local verification and emit a local receipt',
        '--ci                       CI mode summary in text output',
        '--explain                  Show why findings matter and remediation in text mode',
        '--out <path>               Write JSON artifact envelope or raw SARIF file for verify result',
        '--run-id <id>              Attach verify step to an existing execution run',
        '--json                     Alias for --format=json',
        '--format <text|json|sarif> Output format',
        '--quiet                    Suppress success output in text mode',
        '--help                     Show help'
      ],
      artifacts: ['.playbook/findings*.json (optional via --out)', '.playbook/execution/runs/** (session runtime state)']
    });
    return ExitCode.Success;
  }

  const normalizedRuleIds = parseRuleIds(options.ruleIds);
  validateVerifyOptions({ ...options, ruleIds: normalizedRuleIds });
  const tracker = createCommandQualityTracker(cwd, 'verify');

  const verifyRules = await loadVerifyRules(cwd);
  const { config } = await Promise.resolve(engine.loadConfig(cwd));
  const policyConfigIssues = options.policy ? await findUnknownPolicyRuleIds(cwd, config.verify.policy.rules, verifyRules) : [];
  const verificationMode = options.localOnly ? 'local-only' : options.local ? 'combined' : 'governance-only';
  const governanceRequested = !options.localOnly;
  const report = governanceRequested
    ? await collectVerifyReport(cwd, {
        ...(options.baseline ? { baselineRef: options.baseline } : {}),
        ...(options.phase ? { phase: options.phase } : {}),
        ...(normalizedRuleIds ? { ruleIds: normalizedRuleIds } : {}),
        ...(policyConfigIssues.length > 0 ? { configIssues: policyConfigIssues } : {})
      })
    : {
        ok: true,
        summary: {
          failures: 0,
          warnings: 0,
          ...(options.baseline ? { baselineRef: options.baseline } : {}),
          ...(options.phase ? { phase: options.phase } : {}),
          ...(normalizedRuleIds ? { ruleIds: normalizedRuleIds } : {})
        },
        failures: [],
        warnings: [],
      };
  const hooklessPolicyWarning = options.policy && governanceRequested
    ? findHooklessPolicyRuleIds(config.verify.policy.rules, verifyRules, policyConfigIssues)
    : undefined;
  if (hooklessPolicyWarning) {
    report.warnings = [...report.warnings, hooklessPolicyWarning];
    if (report.summary) report.summary.warnings = report.warnings.length;
  }
  const nextActions = governanceRequested ? collectNextActions(report, verifyRules) : [];
  // A non-array policy list (for example a string) is reported by the engine as config.invalid; never iterate it.
  const configuredPolicyRules = new Set<string>(Array.isArray(config.verify.policy.rules) ? config.verify.policy.rules : []);
  const policyEvaluation: PolicyEvaluation[] = report.failures
    .map((failure: VerifyFailure): PolicyEvaluation | undefined => {
      const rule = verifyRules.find((candidate) => candidate.check({ failure }));
      if (!rule?.policy) {
        return undefined;
      }
      if (!configuredPolicyRules.has(rule.policy.id)) {
        return undefined;
      }

      return {
        failureId: failure.id,
        policyId: rule.policy.id,
        ruleId: rule.id,
        message: failure.message,
        remediation: rule.remediation ?? (failure.fix ? [failure.fix] : undefined)
      };
    })
    .filter((policy): policy is PolicyEvaluation => Boolean(policy));

  const policyFailureIds = new Set(policyEvaluation.map((policy) => policy.failureId));
  const policyViolations: Array<Omit<PolicyEvaluation, 'failureId'>> = policyEvaluation
    .map((policy: PolicyEvaluation) => ({
      policyId: policy.policyId,
      ruleId: policy.ruleId,
      message: policy.message,
      remediation: policy.remediation
    }))
    .sort((left: Omit<PolicyEvaluation, 'failureId'>, right: Omit<PolicyEvaluation, 'failureId'>) => {
      const idDiff = left.policyId.localeCompare(right.policyId);
      if (idDiff !== 0) {
        return idDiff;
      }
      return left.message.localeCompare(right.message);
    });

  const inPolicyMode = options.policy;
  const hasConfigFailures = report.failures.some((failure: VerifyFailure) => failure.id === 'config.invalid');
  // In policy mode only policy violations and config failures gate the run; both are errors, the rest is info.
  const gatesPolicyMode = (failure: VerifyFailure): boolean => policyFailureIds.has(failure.id) || failure.id === 'config.invalid';
  const governanceOk = inPolicyMode ? policyViolations.length === 0 && !hasConfigFailures : report.ok;
  const localVerification = options.local || options.localOnly
    ? engine.runLocalVerification(cwd, config, {
        mode: options.localOnly ? 'local-only' : 'combined',
        governanceReport: options.localOnly ? undefined : report,
      })
    : null;
  const ok = options.localOnly
    ? localVerification?.receipt.local_verification.status === 'passed'
    : governanceOk && (!localVerification || localVerification.receipt.local_verification.status === 'passed');
  const exitCode = ok ? ExitCode.Success : ExitCode.PolicyFailure;
  const runId = resolveRunId(cwd, options.runId);
  const run = engine.appendExecutionStep(cwd, runId, {
    kind: 'verify',
    status: ok ? 'passed' : 'failed',
    inputs: { policyMode: inPolicyMode, phase: options.phase, ruleIds: normalizedRuleIds, verificationMode },
    outputs: {
      failures: report.failures.length,
      warnings: report.warnings.length,
      ok,
      verificationMode,
      localVerificationStatus: localVerification?.receipt.local_verification.status ?? null,
    },
    evidence: [
      ...(options.outFile ? [{ id: 'evidence-findings-artifact', kind: 'artifact' as const, ref: options.outFile }] : []),
      ...(localVerification ? [
        { id: 'evidence-local-verification-receipt', kind: 'artifact' as const, ref: localVerification.receiptPath },
        { id: 'evidence-local-verification-receipt-log', kind: 'artifact' as const, ref: localVerification.receiptLogPath },
      ] : []),
      ...report.failures.map((failure, index) => ({
        id: `evidence-finding-${String(index + 1).padStart(3, '0')}`,
        kind: 'finding' as const,
        ref: `verify.failure.${failure.id}`,
        note: failure.message
      }))
    ]
  });

  const runArtifactPath = engine.executionRunPath(cwd, runId);
  engine.attachSessionRunState(cwd, {
    step: 'verify',
    runId,
    goal: inPolicyMode ? 'verify repository policy posture' : 'verify repository governance',
    artifacts: [
      { artifact: runArtifactPath, kind: 'run' },
      ...(options.outFile ? [{ artifact: options.outFile, kind: 'finding' as const }] : []),
      ...(localVerification ? [{ artifact: localVerification.receiptPath, kind: 'finding' as const }] : []),
    ]
  });
  const hasApplyStep = run.steps.some((step: { kind: string }) => step.kind === 'apply');
  if (hasApplyStep) {
    engine.completeExecutionRun(cwd, runId, ok
      ? { status: 'passed', summary: 'Remediation run completed and verification passed.' }
      : { status: 'partial', summary: 'Remediation run completed but verification failed.', failure_cause: 'verification_failed' });
  }

  const resultPayload = {
    command: 'verify',
    ok,
    exitCode,
    summary: options.localOnly
      ? (ok ? 'Local verification passed.' : 'Local verification failed.')
      : (ok ? 'Verification passed.' : inPolicyMode ? 'Policy verification failed.' : 'Verification failed.'),
    phase: options.phase,
    selectedRules: normalizedRuleIds ?? report.summary.ruleIds,
    findings: [
      ...report.failures.map((failure: VerifyFailure) => ({
        ...resolveFailureGuidance(verifyRules, failure),
        id: inPolicyMode ? `verify.rule.${failure.id}` : `verify.failure.${failure.id}`,
        level: inPolicyMode ? (gatesPolicyMode(failure) ? ('error' as const) : ('info' as const)) : ('error' as const),
        message: failure.message,
        evidence: failure.evidence
      })),
      ...report.warnings.map((warning: VerifyWarning) => ({
        id: `verify.warning.${warning.id}`,
        level: 'warning' as const,
        message: warning.message,
        evidence: warning.evidence
      }))
    ],
    findingState: report.findingState,
    nextActions,
    policyViolations: inPolicyMode ? policyViolations : undefined,
    verificationMode,
    workflow: localVerification ? {
      provider: localVerification.receipt.provider,
      verification: localVerification.receipt.workflow.verification,
      publishing: localVerification.receipt.workflow.publishing,
      deployment: localVerification.receipt.workflow.deployment,
    } : undefined,
    localVerification: localVerification ? {
      configured: localVerification.receipt.local_verification.configured,
      status: localVerification.receipt.local_verification.status,
      receiptPath: localVerification.receiptPath,
      receiptLogPath: localVerification.receiptLogPath,
      command: localVerification.receipt.local_verification.command,
      summary: localVerification.receipt.summary,
    } : undefined,
  };

  // Text mode: `--out` still writes the JSON result envelope; the text report prints as usual.
  if (options.format === 'text') {
    writeRequestedJsonArtifact({ cwd, command: 'verify', payload: buildResult(resultPayload), outFile: options.outFile });
  }

  if (options.format === 'text' && !options.ci && !options.explain && !inPolicyMode) {
    if (options.localOnly) {
      console.log(ok ? 'playbook verify --local-only: PASS' : 'playbook verify --local-only: FAIL');
      if (localVerification) {
        console.log(`Local verification receipt: ${localVerification.receiptPath}`);
        console.log(`Command: ${localVerification.receipt.local_verification.command?.command ?? 'unconfigured'}`);
      }
    } else {
      console.log(engine.formatHuman(report));
      if (localVerification) {
        console.log(`Local verification: ${localVerification.receipt.local_verification.status.toUpperCase()}`);
        console.log(`Local verification receipt: ${localVerification.receiptPath}`);
      }
    }
    if (!ok) {
      printCompactNextActions(nextActions);
    }
    tracker.finish({
      inputsSummary: `policy=${inPolicyMode ? 'on' : 'off'}; mode=${verificationMode}; phase=${options.phase ?? 'full'}; rules=${normalizedRuleIds?.join(',') ?? 'all'}`,
      artifactsWritten: [options.outFile, localVerification?.receiptPath, localVerification?.receiptLogPath].filter((entry): entry is string => Boolean(entry)),
      downstreamArtifactsProduced: [options.outFile, localVerification?.receiptPath, localVerification?.receiptLogPath].filter((entry): entry is string => Boolean(entry)),
      successStatus: ok ? 'success' : 'failure',
      warningsCount: report.warnings.length,
      confidenceScore: ok ? 0.9 : 0.3
    });
    return exitCode;
  }

  if (options.format === 'text' && options.ci && !options.explain && !inPolicyMode) {
    if (!options.quiet || !ok) {
      console.log(options.localOnly
        ? (ok ? 'playbook verify --local-only: PASS' : 'playbook verify --local-only: FAIL')
        : (ok ? 'playbook verify: PASS' : 'playbook verify: FAIL'));
      if (localVerification) {
        console.log(`Local verification: ${localVerification.receipt.local_verification.status}`);
      }
      if (!ok) {
        printCompactNextActions(nextActions);
      }
    }
    tracker.finish({
      inputsSummary: `policy=${inPolicyMode ? 'on' : 'off'}; mode=${verificationMode}; phase=${options.phase ?? 'full'}; rules=${normalizedRuleIds?.join(',') ?? 'all'}`,
      artifactsWritten: [options.outFile, localVerification?.receiptPath, localVerification?.receiptLogPath].filter((entry): entry is string => Boolean(entry)),
      downstreamArtifactsProduced: [options.outFile, localVerification?.receiptPath, localVerification?.receiptLogPath].filter((entry): entry is string => Boolean(entry)),
      successStatus: ok ? 'success' : 'failure',
      warningsCount: report.warnings.length,
      confidenceScore: ok ? 0.9 : 0.3
    });
    return exitCode;
  }

  const sarifResults: SarifResult[] = [
    ...report.failures.map<SarifResult>((failure: VerifyFailure) => {
      const guidance = resolveFailureGuidance(verifyRules, failure);
      return {
        ruleId: failure.id,
        level: inPolicyMode ? (gatesPolicyMode(failure) ? 'error' : 'note') : 'error',
        message: failure.message,
        evidence: failure.evidence,
        explanation: guidance.explanation,
        remediation: guidance.remediation,
        findingId: failure.findingId,
        normalizedLocation: failure.normalizedLocation,
        evidenceHash: failure.evidenceHash,
        baselineRef: failure.baselineRef,
        state: failure.state
      };
    }),
    ...report.warnings.map<SarifResult>((warning: VerifyWarning) => ({
      ruleId: warning.id,
      level: 'warning',
      message: warning.message,
      evidence: warning.evidence,
      findingId: warning.findingId,
      normalizedLocation: warning.normalizedLocation,
      evidenceHash: warning.evidenceHash,
      baselineRef: warning.baselineRef,
      state: warning.state
    }))
  ];

  if (options.format === 'sarif') {
    const sarifPayload = buildSarifLog(sarifResults, report.summary);
    if (options.outFile) {
      writeStructuredOutput(options.outFile, sarifPayload);
    }
    console.log(JSON.stringify(sarifPayload, null, 2));
    tracker.finish({
      inputsSummary: `policy=${inPolicyMode ? 'on' : 'off'}; mode=${verificationMode}; phase=${options.phase ?? 'full'}; rules=${normalizedRuleIds?.join(',') ?? 'all'}; format=sarif`,
      artifactsWritten: [options.outFile, localVerification?.receiptPath, localVerification?.receiptLogPath].filter((entry): entry is string => Boolean(entry)),
      downstreamArtifactsProduced: [options.outFile, localVerification?.receiptPath, localVerification?.receiptLogPath].filter((entry): entry is string => Boolean(entry)),
      successStatus: ok ? 'success' : 'failure',
      warningsCount: report.warnings.length,
      confidenceScore: ok ? 0.9 : 0.3
    });
    return exitCode;
  }

  if (options.format === 'json' && options.outFile) {
    emitJsonOutput({ cwd, command: 'verify', payload: buildResult(resultPayload), outFile: options.outFile });
    tracker.finish({
      inputsSummary: `policy=${inPolicyMode ? 'on' : 'off'}; mode=${verificationMode}; phase=${options.phase ?? 'full'}; rules=${normalizedRuleIds?.join(',') ?? 'all'}`,
      artifactsWritten: [options.outFile, localVerification?.receiptPath, localVerification?.receiptLogPath].filter((entry): entry is string => Boolean(entry)),
      downstreamArtifactsProduced: [options.outFile, localVerification?.receiptPath, localVerification?.receiptLogPath].filter((entry): entry is string => Boolean(entry)),
      successStatus: ok ? 'success' : 'failure',
      warningsCount: report.warnings.length,
      confidenceScore: ok ? 0.9 : 0.3
    });
    return exitCode;
  }

  emitResult({
    format: options.format,
    quiet: options.quiet,
    explain: options.explain,
    ...resultPayload
  });

  tracker.finish({
    inputsSummary: `policy=${inPolicyMode ? 'on' : 'off'}; mode=${verificationMode}; phase=${options.phase ?? 'full'}; rules=${normalizedRuleIds?.join(',') ?? 'all'}`,
    artifactsWritten: [options.outFile, localVerification?.receiptPath, localVerification?.receiptLogPath].filter((entry): entry is string => Boolean(entry)),
    downstreamArtifactsProduced: [options.outFile, localVerification?.receiptPath, localVerification?.receiptLogPath].filter((entry): entry is string => Boolean(entry)),
    successStatus: ok ? 'success' : 'failure',
    warningsCount: report.warnings.length,
    confidenceScore: ok ? 0.9 : 0.3
  });
  return exitCode;
};
