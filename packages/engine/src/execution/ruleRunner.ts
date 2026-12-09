import type { Rule, RuleFailure, RuleWarning } from './types.js';

export type RuleRunnerResult = {
  failures: RuleFailure[];
  warnings: RuleWarning[];
};

export class RuleRunner {
  constructor(private readonly rules: Rule[]) {}

  run(context: { repoRoot: string; changedFiles: string[]; baseRef?: string; baseSha?: string }): RuleRunnerResult {
    const results = this.rules.map((rule) =>
      rule.check({ repoRoot: context.repoRoot, changedFiles: context.changedFiles, baseRef: context.baseRef, baseSha: context.baseSha })
    );

    return { failures: results.flatMap((result) => result.failures), warnings: results.flatMap((result) => result.warnings ?? []) };
  }
}
