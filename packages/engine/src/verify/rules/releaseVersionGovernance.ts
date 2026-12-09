import type { ReportFailure, ReportWarning } from '../../report/types.js';
import { evaluateReleaseGovernance } from '../../release/index.js';

export const verifyReleaseVersionGovernance = (
  repoRoot: string,
  options: { baseRef?: string; baseSha?: string }
): { failures: ReportFailure[]; warnings: ReportWarning[] } => {
  if (!options.baseRef || !options.baseSha) {
    return { failures: [], warnings: [] };
  }

  return evaluateReleaseGovernance(repoRoot, {
    baseRef: options.baseRef,
    baseSha: options.baseSha
  });
};
