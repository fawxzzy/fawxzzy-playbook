import fs from 'node:fs';
import path from 'node:path';
import { normalizeMemoryEvent } from '../memory/index.js';
import type { MemoryEvent } from '../memory/types.js';
import type { MemoryReplayIndex } from '../schema/memoryReplay.js';
import { compareText, toRepoRelativePath } from './text.js';
import { emptySourceReport, finalizeSourceReport, type ReplaySourceRead, type ReplayUnit } from './units.js';

export const MEMORY_INDEX_RELATIVE_PATH = '.playbook/memory/index.json' as const;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const uniqueSorted = (values: string[]): string[] => [...new Set(values.filter((value) => value.length > 0))].sort(compareText);
const safeDate = (value: unknown): string => {
  if (typeof value !== 'string') return new Date(0).toISOString();
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? new Date(0).toISOString() : new Date(timestamp).toISOString();
};
const hasTruthySignal = (inputs: MemoryEvent['salienceInputs'], keys: string[]): boolean => keys.some((key) => inputs[key] === true || inputs[key] === 'true');

const toTemporalUnit = (sourcePath: string, event: MemoryEvent): ReplayUnit => {
  const modules = uniqueSorted(event.scope.modules);
  const blastRadius = clamp(Number(event.salienceInputs.blastRadius ?? event.salienceInputs.failureCount ?? modules.length ?? 1), 1, 10);
  const crossModuleSpread = clamp(Number(event.salienceInputs.crossModuleSpread ?? event.salienceInputs.moduleSpread ?? modules.length ?? 1), 1, 10);
  const recurrence = clamp(Number(event.salienceInputs.recurrence ?? event.salienceInputs.recurrenceCount ?? 1), 1, 10);
  const unresolvedOwnership = hasTruthySignal(event.salienceInputs, ['ownershipGap', 'unresolvedOwnership']);
  const unresolvedDocs = hasTruthySignal(event.salienceInputs, ['docsGap', 'docsCoverageGap']);
  const remediationSignal = hasTruthySignal(event.salienceInputs, ['novelSuccessfulRemediation', 'successfulRemediation']) ? 1 : event.outcome.status === 'success' ? 1 : 0;

  return {
    source: 'temporal-events',
    unitId: event.eventInstanceId,
    sourcePath,
    groupKey: event.eventFingerprint,
    recurrenceKey: event.eventInstanceId,
    runId: null,
    createdAt: safeDate(event.createdAt),
    modules,
    ruleIds: uniqueSorted(event.scope.ruleIds),
    kind: null,
    title: '',
    summary: '',
    module: '',
    ruleId: '',
    failureShape: '',
    tokens: [],
    linkIds: [],
    severity: event.riskSummary.level,
    recurrenceWeight: recurrence,
    blastRadius,
    crossModuleSpread,
    ownershipDocsGap: Number(unresolvedOwnership) + Number(unresolvedDocs),
    novelSuccessfulRemediationSignal: remediationSignal
  };
};

const readIndex = (projectRoot: string): { index: MemoryReplayIndex | null; error: string | null } => {
  const fullPath = path.join(projectRoot, MEMORY_INDEX_RELATIVE_PATH);
  if (!fs.existsSync(fullPath)) return { index: null, error: null };
  try {
    const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as { schemaVersion?: string; events?: unknown };
    // A repository-event-only index (`by_event_type` without `events[]`) means zero temporal events; never an error.
    const events = Array.isArray(parsed.events) ? parsed.events : [];
    return {
      index: {
        schemaVersion: parsed.schemaVersion,
        events: events
          .filter((entry): entry is { eventId: string; relativePath: string } =>
            Boolean(entry) && typeof (entry as { eventId?: unknown }).eventId === 'string' && typeof (entry as { relativePath?: unknown }).relativePath === 'string')
          .map((entry) => ({ eventId: entry.eventId, relativePath: toRepoRelativePath(entry.relativePath) }))
      },
      error: null
    };
  } catch (error) {
    return { index: null, error: `invalid JSON: ${error instanceof Error ? error.message : String(error)}` };
  }
};

/** Source a: temporal memory events listed in `.playbook/memory/index.json` `events[]`. */
export const readTemporalReplaySource = (projectRoot: string): ReplaySourceRead => {
  const report = emptySourceReport([MEMORY_INDEX_RELATIVE_PATH]);
  const { index, error } = readIndex(projectRoot);
  if (error) {
    report.skipped.push({ path: MEMORY_INDEX_RELATIVE_PATH, reason: error });
    return { source: 'temporal-events', report: finalizeSourceReport(report), units: [] };
  }
  if (!index) return { source: 'temporal-events', report: finalizeSourceReport(report), units: [] };

  report.filesRead += 1;
  const units: ReplayUnit[] = [];
  const entries = [...index.events].sort((a, b) => compareText(`${a.eventId}:${a.relativePath}`, `${b.eventId}:${b.relativePath}`));
  for (const entry of entries) {
    const fullEventPath = path.join(projectRoot, entry.relativePath);
    if (!fs.existsSync(fullEventPath)) {
      report.skipped.push({ path: entry.relativePath, reason: 'listed in the memory index but the event file is missing' });
      continue;
    }
    try {
      const event = normalizeMemoryEvent(JSON.parse(fs.readFileSync(fullEventPath, 'utf8')) as Record<string, unknown>);
      units.push(toTemporalUnit(entry.relativePath, event));
      report.filesRead += 1;
    } catch (readError) {
      report.skipped.push({ path: entry.relativePath, reason: `unreadable event: ${readError instanceof Error ? readError.message : String(readError)}` });
    }
  }
  report.unitsFound = units.length;
  return { source: 'temporal-events', report: finalizeSourceReport(report), units };
};
