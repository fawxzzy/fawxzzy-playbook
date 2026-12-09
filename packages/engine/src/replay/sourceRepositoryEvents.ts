import fs from 'node:fs';
import path from 'node:path';
import { compareText, sanitizeReplayText, stableReplayHash, tokenizeReplayText } from './text.js';
import { emptySourceReport, finalizeSourceReport, type ReplaySourceRead, type ReplayUnit } from './units.js';

export const REPOSITORY_EVENTS_RELATIVE_DIR = '.playbook/memory/events' as const;

const REPLAYED_EVENT_TYPES = new Set(['execution_outcome', 'lane_transition', 'command_quality', 'command_execution']);
const BLOCKED_STATES = new Set(['blocked', 'failed', 'failure', 'rejected', 'error', 'cancelled', 'canceled', 'abandoned']);

type RawRepositoryEvent = Record<string, unknown> & { payload?: Record<string, unknown> };

const field = (event: RawRepositoryEvent, key: string): string => {
  const value = event.payload?.[key] ?? event[key];
  return typeof value === 'string' ? value : '';
};

/** Lowercase slug; drops the `-in-<kind>-pr` lane-type suffix and collapses digit runs so one cause class shares one key. */
export const normalizeCause = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-in-[a-z0-9-]+-pr$/, '')
    .replace(/\d+/g, '#');

const normalizeScope = (value: string): string => value.toLowerCase().replace(/\d+/g, '#') || 'unknown-subject';

const parseSummaryField = (summary: string, key: string): string | null => {
  const match = new RegExp(`(?:^|;)\\s*${key}=([^;]*)`).exec(summary);
  return match ? match[1].trim() : null;
};

const parseModules = (summary: string): string[] => {
  const modules = parseSummaryField(summary, 'modules');
  if (!modules) return [];
  return [...new Set(modules.split(',').map((entry) => entry.split(':')[0]?.trim() ?? '').filter((entry) => entry.length > 0))].sort(compareText);
};

type Classified = { state: string; cause: string; scope: string; modules: string[] } | null;

/** Returns null for successful or out-of-scope events: only failed/blocked/non-success events are replayed. */
const classify = (event: RawRepositoryEvent): Classified => {
  const eventType = String(event.event_type);
  if (eventType === 'lane_transition') {
    const toState = field(event, 'to_state').toLowerCase();
    if (!BLOCKED_STATES.has(toState)) return null;
    const cause = normalizeCause(field(event, 'reason')) || `${normalizeCause(field(event, 'from_state'))}->${normalizeCause(toState)}`;
    return { state: toState, cause, scope: normalizeScope(field(event, 'lane_id') || String(event.subject ?? '')), modules: [] };
  }
  if (eventType === 'execution_outcome') {
    const outcome = field(event, 'outcome').toLowerCase() || 'unknown';
    if (outcome === 'success') return null;
    const summary = field(event, 'summary');
    const red = parseSummaryField(summary, 'first-sha-red');
    const checks = red && red.toLowerCase() !== 'none'
      ? [...new Set(red.split('|').map(normalizeCause).filter((entry) => entry.length > 0))].sort(compareText)
      : [];
    const cause = checks.length > 0 ? `first-sha-red:${checks.join('+')}` : `outcome:${normalizeCause(outcome)}`;
    return { state: outcome, cause, scope: normalizeScope(field(event, 'lane_id') || String(event.subject ?? '')), modules: parseModules(summary) };
  }
  const status = field(event, 'success_status').toLowerCase() || 'unknown';
  if (status === 'success') return null;
  return { state: status, cause: `status:${normalizeCause(status)}`, scope: field(event, 'command_name') || String(event.subject ?? 'unknown-command'), modules: [] };
};

const toTimestamp = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
};

/** Source b: repository events in `.playbook/memory/events/*.json` (failed, blocked or other non-success only). */
export const readRepositoryEventReplaySource = (projectRoot: string): ReplaySourceRead => {
  const report = emptySourceReport([`${REPOSITORY_EVENTS_RELATIVE_DIR}/*.json`]);
  const eventsDir = path.join(projectRoot, REPOSITORY_EVENTS_RELATIVE_DIR);
  if (!fs.existsSync(eventsDir)) return { source: 'repository-events', report: finalizeSourceReport(report), units: [] };

  const units: ReplayUnit[] = [];
  const files = fs
    .readdirSync(eventsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort(compareText);

  for (const fileName of files) {
    const relativePath = `${REPOSITORY_EVENTS_RELATIVE_DIR}/${fileName}`;
    let event: RawRepositoryEvent;
    try {
      event = JSON.parse(fs.readFileSync(path.join(eventsDir, fileName), 'utf8')) as RawRepositoryEvent;
    } catch (error) {
      report.skipped.push({ path: relativePath, reason: `invalid JSON: ${error instanceof Error ? error.message : String(error)}` });
      continue;
    }
    // Temporal memory events share this folder; they have no event_type and belong to the temporal source.
    if (!event || typeof event !== 'object' || typeof event.event_type !== 'string') continue;
    report.filesRead += 1;
    const classified = REPLAYED_EVENT_TYPES.has(event.event_type) ? classify(event) : null;
    if (!classified) {
      report.unitsIgnored += 1;
      continue;
    }

    const eventId = typeof event.event_id === 'string' && event.event_id.length > 0 ? event.event_id : fileName.replace(/\.json$/, '');
    const groupKey = `repository-event:${stableReplayHash(`${event.event_type}|${classified.cause}|${classified.scope}`)}`;
    units.push({
      source: 'repository-events',
      unitId: eventId,
      sourcePath: relativePath,
      groupKey,
      recurrenceKey: eventId,
      runId: typeof event.run_id === 'string' && event.run_id.length > 0 ? event.run_id : null,
      createdAt: toTimestamp(event.timestamp),
      modules: classified.modules,
      ruleIds: [],
      kind: 'failure_mode',
      title: sanitizeReplayText(`${event.event_type} ${classified.state}: ${classified.cause}`),
      summary: '',
      module: classified.scope,
      ruleId: `repository-event.${event.event_type}`,
      failureShape: classified.cause,
      tokens: tokenizeReplayText(`${classified.state} ${classified.cause}`),
      linkIds: [],
      severity: 'medium',
      recurrenceWeight: 1,
      blastRadius: 1,
      crossModuleSpread: Math.max(1, classified.modules.length),
      ownershipDocsGap: 0,
      novelSuccessfulRemediationSignal: 0
    });
  }

  report.unitsFound = units.length;
  return { source: 'repository-events', report: finalizeSourceReport(report), units };
};

/** Cluster-level summary for a group of repository events that share one fingerprint. */
export const summarizeRepositoryEventGroup = (units: ReplayUnit[]): string => {
  const lead = units[0];
  const eventType = lead.ruleId.replace(/^repository-event\./, '');
  const subjects = new Set(units.map((unit) => unit.runId ?? unit.unitId)).size;
  const latest = units.map((unit) => unit.createdAt).filter((value): value is string => value !== null).sort(compareText).at(-1);
  return `${units.length} non-success ${eventType} events with cause ${lead.failureShape} across ${subjects} subjects${latest ? ` (latest ${latest})` : ''}.`;
};
