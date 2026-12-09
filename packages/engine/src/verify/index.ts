import path from 'node:path';
import { collectScmContext } from '@zachariahredfield/playbook-core';
import { loadConfig } from '../config/load.js';
import { validateVerifyRulesConfig, type VerifyRuleConfigIssue } from '../config/validateVerifyRules.js';
import { getChangedFiles } from '../git/diff.js';
import type { VerifyReport } from '../report/types.js';
import { loadRuleRegistry } from '../plugins/unifiedPluginRegistry.js';
import { RuleRunner } from '../execution/ruleRunner.js';
import { compactPatterns } from '../compaction/compactPatterns.js';
import { buildVerifyMemoryEvent, captureMemoryRuntimeEventSafe } from '../memory/runtimeEvents.js';
import { VERIFY_FINDING_STATE_RELATIVE_PATH, buildVerifyFindingFingerprints, buildVerifyFindingObservations, deriveVerifyFindingState } from '../verification/findingState.js';

export const VERIFY_PHASE_RULES = {
  preflight: ['release.version-governance']
} as const;

export type VerifyPhase = keyof typeof VERIFY_PHASE_RULES;

export type VerifyRepoOptions = {
  baselineRef?: string;
  phase?: VerifyPhase;
  ruleIds?: string[];
  /** Config issues the caller found (the CLI checks verify.policy.rules against its full rule registry); reported as config.invalid. */
  configIssues?: VerifyRuleConfigIssue[];
};

const filterRulesForExecution = <T extends { id: string }>(rules: T[], options: VerifyRepoOptions): T[] => {
  const phaseRuleIds = options.phase ? VERIFY_PHASE_RULES[options.phase] : undefined;
  const requestedRuleIds = options.ruleIds?.filter((ruleId) => ruleId.trim().length > 0);
  if (requestedRuleIds && requestedRuleIds.length > 0) {
    const registeredRuleIds = [...new Set(rules.map((rule) => rule.id))].sort();
    const unknownRuleIds = requestedRuleIds.filter((ruleId) => !registeredRuleIds.includes(ruleId));
    if (unknownRuleIds.length > 0) {
      throw new Error(`playbook verify: unknown rule id(s): ${unknownRuleIds.join(', ')}. Valid rule ids: ${registeredRuleIds.join(', ')}.`);
    }
    if (phaseRuleIds) {
      const outsidePhaseRuleIds = requestedRuleIds.filter((ruleId) => !phaseRuleIds.includes(ruleId as (typeof phaseRuleIds)[number]));
      if (outsidePhaseRuleIds.length > 0) {
        throw new Error(`playbook verify: rule id(s) not in phase "${options.phase}": ${outsidePhaseRuleIds.join(', ')}. Valid rule ids for this phase: ${[...phaseRuleIds].sort().join(', ')}.`);
      }
    }
  }
  const selectedRuleIds = requestedRuleIds && requestedRuleIds.length > 0
    ? new Set(requestedRuleIds)
    : (phaseRuleIds ? new Set(phaseRuleIds) : null);

  if (!selectedRuleIds) {
    return rules;
  }

  const selectedRules = rules.filter((rule) => selectedRuleIds.has(rule.id));
  if (selectedRules.length === 0) {
    throw new Error(`playbook verify: rule selection matched no registered rules (${[...selectedRuleIds].join(', ')}).`);
  }
  return selectedRules;
};

export const verifyRepo = (repoRoot: string, options: VerifyRepoOptions = {}): VerifyReport => {
  const warnings: VerifyReport['warnings'] = [];
  const { config: loadedConfig, warning: cfgWarning, issues: loadIssues = [] } = loadConfig(repoRoot);
  if (cfgWarning) warnings.push({ id: 'config-missing', message: cfgWarning });
  const { config, issues: ruleConfigIssues } = validateVerifyRulesConfig(loadedConfig);
  const configIssues = [...loadIssues, ...ruleConfigIssues, ...(options.configIssues ?? [])];

  const scmContext = collectScmContext(repoRoot);
  if (scmContext.diffBase.warning) warnings.push({ id: 'base-selection', message: scmContext.diffBase.warning });
  const baselineRef = options.baselineRef?.trim() || scmContext.diffBase.baseRef?.trim() || 'main';

  const changedFiles = scmContext.diffBase.baseSha ? getChangedFiles(repoRoot, scmContext.diffBase.baseSha) : [];

  const selectedRules = filterRulesForExecution(loadRuleRegistry(repoRoot, config), options);
  const selectedRuleIds = new Set(selectedRules.map((rule) => rule.id));
  const configFailures: VerifyReport['failures'] = configIssues
    .filter((issue) => issue.ruleId === null || selectedRuleIds.has(issue.ruleId))
    .map((issue) => ({
      id: 'config.invalid',
      message: issue.message,
      evidence: issue.key,
      fix: `Correct ${issue.key} in playbook.config.json to the documented shape.`
    }));
  const runner = new RuleRunner(selectedRules);
  const ruleResult = runner.run({
    repoRoot,
    changedFiles,
    baseRef: scmContext.diffBase.baseRef,
    baseSha: scmContext.diffBase.baseSha
  });
  const failures = [...configFailures, ...ruleResult.failures];
  warnings.push(...ruleResult.warnings);
  const findingFingerprints = buildVerifyFindingFingerprints({
    baselineRef,
    findings: buildVerifyFindingObservations({ failures, warnings })
  });
  const annotatedFailures = failures.map((failure, index) => ({
    ...failure,
    ...findingFingerprints[index]
  }));
  const annotatedWarnings = warnings.map((warning, index) => ({
    ...warning,
    ...findingFingerprints[failures.length + index]
  }));

  const report: VerifyReport = {
    ok: annotatedFailures.length === 0,
    summary: {
      failures: annotatedFailures.length,
      warnings: annotatedWarnings.length,
      baseRef: scmContext.diffBase.baseRef,
      baseSha: scmContext.diffBase.baseSha,
      baselineRef: options.baselineRef?.trim() ? baselineRef : undefined,
      phase: options.phase,
      ruleIds: options.ruleIds
    },
    failures: annotatedFailures,
    warnings: annotatedWarnings
  };

  try {
    compactPatterns(repoRoot, report);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    report.warnings.push({ id: 'pattern-compaction', message: `Pattern compaction skipped: ${message}` });
    report.summary.warnings = report.warnings.length;
  }

  const findingState = deriveVerifyFindingState(repoRoot, {
    baselineRef,
    findings: buildVerifyFindingObservations(report)
  });
  if (options.baselineRef?.trim()) {
    report.findingState = {
      artifactPath: path.join(repoRoot, VERIFY_FINDING_STATE_RELATIVE_PATH),
      ...findingState
    };
    const stateByFindingId = new Map(findingState.findings.map((entry) => [entry.findingId, entry.state] as const));
    report.failures = report.failures.map((failure) => ({
      ...failure,
      state: failure.findingId ? stateByFindingId.get(failure.findingId) : undefined
    }));
    report.warnings = report.warnings.map((warning) => ({
      ...warning,
      state: warning.findingId ? stateByFindingId.get(warning.findingId) : undefined
    }));
  }

  captureMemoryRuntimeEventSafe(
    repoRoot,
    buildVerifyMemoryEvent({
      repoId: repoRoot,
      report
    })
  );

  return report;
};
