import fs from 'node:fs';
import path from 'node:path';
import { compareText, sanitizeReplayText } from './text.js';
import { emptySourceReport, finalizeSourceReport, type ReplaySourceRead, type ReplayUnit } from './units.js';

export const LEARN_DRAFT_RELATIVE_PATH = '.playbook/knowledge/candidates.json' as const;

const MAX_LISTED_EVIDENCE = 3;

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

/** `learn draft` writes either the plain result or the `{ artifact, checksum, data }` envelope. */
const unwrap = (payload: unknown): Record<string, unknown> | null => {
  const record = asRecord(payload);
  if (!record) return null;
  return asRecord(record.data) && Array.isArray(asRecord(record.data)?.candidates) ? asRecord(record.data) : record;
};

/** Source e: draft knowledge candidates written by `playbook learn draft`. */
export const readLearnDraftReplaySource = (projectRoot: string): ReplaySourceRead => {
  const report = emptySourceReport([LEARN_DRAFT_RELATIVE_PATH]);
  const filePath = path.join(projectRoot, LEARN_DRAFT_RELATIVE_PATH);
  if (!fs.existsSync(filePath)) return { source: 'learn-draft', report: finalizeSourceReport(report), units: [] };

  let draft: Record<string, unknown> | null;
  try {
    draft = unwrap(JSON.parse(fs.readFileSync(filePath, 'utf8')));
  } catch (error) {
    report.skipped.push({ path: LEARN_DRAFT_RELATIVE_PATH, reason: `invalid JSON: ${error instanceof Error ? error.message : String(error)}` });
    return { source: 'learn-draft', report: finalizeSourceReport(report), units: [] };
  }
  if (!draft || !Array.isArray(draft.candidates)) {
    report.skipped.push({ path: LEARN_DRAFT_RELATIVE_PATH, reason: 'not a learn draft: no candidates array' });
    return { source: 'learn-draft', report: finalizeSourceReport(report), units: [] };
  }

  report.filesRead = 1;
  const runId = typeof draft.headSha === 'string' && draft.headSha.length > 0 ? draft.headSha : null;
  const units: ReplayUnit[] = [];
  for (const raw of draft.candidates) {
    const candidate = asRecord(raw);
    const candidateId = typeof candidate?.candidateId === 'string' ? candidate.candidateId.trim() : '';
    const theme = typeof candidate?.theme === 'string' ? sanitizeReplayText(candidate.theme, 80) : '';
    if (!candidate || !candidateId || !theme) {
      report.unitsIgnored += 1;
      continue;
    }
    const evidence = (Array.isArray(candidate.evidence) ? candidate.evidence : [])
      .map((entry) => asRecord(entry)?.path)
      .filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
      .sort(compareText);
    const listed = evidence.slice(0, MAX_LISTED_EVIDENCE).join(', ');
    units.push({
      source: 'learn-draft',
      unitId: `learn-draft:${candidateId}`,
      sourcePath: LEARN_DRAFT_RELATIVE_PATH,
      groupKey: `learn-draft:${theme}`,
      recurrenceKey: candidateId,
      runId,
      createdAt: null,
      modules: [],
      ruleIds: [],
      kind: 'open_question',
      title: sanitizeReplayText(`Learn draft theme: ${theme}`),
      summary: sanitizeReplayText(`Draft knowledge candidate for theme ${theme} from ${evidence.length} changed files${listed ? ` (${listed}${evidence.length > MAX_LISTED_EVIDENCE ? ', ...' : ''})` : ''}.`),
      module: theme,
      ruleId: 'learn-draft.theme',
      failureShape: theme,
      // Themes are one or two generic words; they never join other sources by text.
      tokens: [],
      linkIds: [],
      severity: 'low',
      recurrenceWeight: 1,
      blastRadius: 1,
      crossModuleSpread: 1,
      ownershipDocsGap: 0,
      novelSuccessfulRemediationSignal: 0
    });
  }

  report.unitsFound = units.length;
  return { source: 'learn-draft', report: finalizeSourceReport(report), units };
};
