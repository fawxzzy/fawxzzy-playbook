import type { MemoryCandidateKind, MemoryReplaySourceId, MemoryReplaySourceReport } from '../schema/memoryReplay.js';
import { compareText, jaccard, sanitizeReplayText } from './text.js';

/** Fixed source order: used for representative selection and every deterministic sort. */
export const REPLAY_SOURCE_ORDER: MemoryReplaySourceId[] = ['note-lessons', 'temporal-events', 'repository-events', 'knowledge-promotions', 'learn-draft'];

export const MIN_REPLAY_RECURRENCE = 2;
export const MAX_REPLAY_CANDIDATES = 50;
export const MAX_PROVENANCE_PER_CANDIDATE = 25;
export const REPLAY_JACCARD_THRESHOLD = 0.6;

export type ReplaySeverity = 'low' | 'medium' | 'high' | 'unknown';

/** One piece of evidence from one source (an event, a note lesson, a promoted item). */
export type ReplayUnit = {
  source: MemoryReplaySourceId;
  /** Provenance id: event id, or a stable pointer such as `note:docs/x.md#L12`. */
  unitId: string;
  /** Repo-relative file the unit was read from. */
  sourcePath: string;
  /** Exact grouping key within the source (fingerprint). */
  groupKey: string;
  /** What counts as one recurrence: the event id, or the note file for lessons. */
  recurrenceKey: string;
  runId: string | null;
  createdAt: string | null;
  modules: string[];
  ruleIds: string[];
  /** Explicit kind (note labels, repository failures); null lets the salience factors decide. */
  kind: MemoryCandidateKind | null;
  title: string;
  summary: string;
  module: string;
  ruleId: string;
  failureShape: string;
  /** Sorted unique tokens for Jaccard joins; empty means the unit never joins by text. */
  tokens: string[];
  /** Ids that join groups across sources (for example the repository event ids a promoted item cites). */
  linkIds: string[];
  severity: ReplaySeverity;
  recurrenceWeight: number;
  blastRadius: number;
  crossModuleSpread: number;
  ownershipDocsGap: number;
  novelSuccessfulRemediationSignal: number;
};

export type ReplaySourceRead = {
  source: MemoryReplaySourceId;
  report: MemoryReplaySourceReport;
  units: ReplayUnit[];
};

export type ReplayGroup = {
  key: string;
  source: MemoryReplaySourceId;
  units: ReplayUnit[];
};

export type ReplayCluster = {
  key: string;
  groups: ReplayGroup[];
  units: ReplayUnit[];
  sources: MemoryReplaySourceId[];
  recurrence: number;
};

const sourceRank = (source: MemoryReplaySourceId): number => REPLAY_SOURCE_ORDER.indexOf(source);

export const compareUnits = (left: ReplayUnit, right: ReplayUnit): number =>
  sourceRank(left.source) - sourceRank(right.source) || compareText(left.sourcePath, right.sourcePath) || compareText(left.unitId, right.unitId);

const compareGroups = (left: ReplayGroup, right: ReplayGroup): number => sourceRank(left.source) - sourceRank(right.source) || compareText(left.key, right.key);

export const emptySourceReport = (paths: string[]): MemoryReplaySourceReport => ({
  paths,
  status: 'missing',
  filesRead: 0,
  unitsFound: 0,
  unitsIgnored: 0,
  skipped: []
});

export const finalizeSourceReport = (report: MemoryReplaySourceReport): MemoryReplaySourceReport => {
  const skipped = report.skipped
    .map((entry) => ({ path: sanitizeReplayText(entry.path), reason: sanitizeReplayText(entry.reason) }))
    .sort((left, right) => compareText(left.path, right.path) || compareText(left.reason, right.reason));
  const status: MemoryReplaySourceReport['status'] =
    report.filesRead === 0 ? (skipped.length > 0 ? 'unreadable' : 'missing') : skipped.length > 0 ? 'partial' : 'read';
  return { ...report, status, skipped };
};

const groupUnits = (units: ReplayUnit[]): ReplayGroup[] => {
  const buckets = new Map<string, ReplayGroup>();
  for (const unit of units) {
    const bucketKey = `${unit.source}\u0000${unit.groupKey}`;
    const existing = buckets.get(bucketKey);
    if (existing) existing.units.push(unit);
    else buckets.set(bucketKey, { key: unit.groupKey, source: unit.source, units: [unit] });
  }
  return [...buckets.values()].map((group) => ({ ...group, units: [...group.units].sort(compareUnits) })).sort(compareGroups);
};

const groupTokens = (group: ReplayGroup): string[] => group.units[0]?.tokens ?? [];

/**
 * Text joins: lessons join lessons (restated rules), and anything joins across sources when one side
 * is a note lesson. Structured sources (events, promoted items, learn drafts) already carry exact
 * fingerprints, so they join each other only through shared event ids.
 */
const mayJoinByText = (left: ReplayGroup, right: ReplayGroup): boolean => left.source === 'note-lessons' || right.source === 'note-lessons';

/** Connected components are independent of visit order, so the clustering is deterministic. */
export const clusterReplayUnits = (units: ReplayUnit[]): ReplayCluster[] => {
  const groups = groupUnits(units);
  const parent = groups.map((_, index) => index);
  const find = (index: number): number => {
    let root = index;
    while (parent[root] !== root) root = parent[root];
    let cursor = index;
    while (parent[cursor] !== root) {
      const next = parent[cursor];
      parent[cursor] = root;
      cursor = next;
    }
    return root;
  };
  const union = (left: number, right: number): void => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot === rightRoot) return;
    if (leftRoot < rightRoot) parent[rightRoot] = leftRoot;
    else parent[leftRoot] = rightRoot;
  };

  const textual = groups
    .map((group, index) => ({ group, index, tokens: groupTokens(group) }))
    .filter((entry) => entry.tokens.length > 0)
    .sort((left, right) => left.tokens.length - right.tokens.length || left.index - right.index);

  for (let i = 0; i < textual.length; i += 1) {
    const left = textual[i];
    for (let j = i + 1; j < textual.length; j += 1) {
      const right = textual[j];
      // Jaccard <= |small| / |large|: once the size ratio falls below the threshold no later entry can match.
      if (left.tokens.length / right.tokens.length < REPLAY_JACCARD_THRESHOLD) break;
      if (!mayJoinByText(left.group, right.group)) continue;
      if (jaccard(left.tokens, right.tokens) >= REPLAY_JACCARD_THRESHOLD) union(left.index, right.index);
    }
  }

  // Link joins: a unit that cites another source's unit id (a promoted item citing repository events).
  const groupByUnitId = new Map<string, number>();
  groups.forEach((group, index) => group.units.forEach((unit) => groupByUnitId.set(unit.unitId, index)));
  groups.forEach((group, index) => {
    for (const unit of group.units) {
      for (const linkId of unit.linkIds) {
        const other = groupByUnitId.get(linkId);
        if (other !== undefined && groups[other].source !== group.source) union(index, other);
      }
    }
  });

  const components = new Map<number, ReplayGroup[]>();
  groups.forEach((group, index) => {
    const root = find(index);
    components.set(root, [...(components.get(root) ?? []), group]);
  });

  return [...components.values()]
    .map((members) => {
      const sortedGroups = [...members].sort(compareGroups);
      const clusterUnits = sortedGroups.flatMap((group) => group.units).sort(compareUnits);
      const sources = REPLAY_SOURCE_ORDER.filter((source) => sortedGroups.some((group) => group.source === source));
      return {
        key: sortedGroups[0].key,
        groups: sortedGroups,
        units: clusterUnits,
        sources,
        recurrence: new Set(clusterUnits.map((unit) => `${unit.source}\u0000${unit.recurrenceKey}`)).size
      };
    })
    .sort((left, right) => compareText(left.key, right.key));
};

export const passesReplayGate = (cluster: ReplayCluster): boolean => cluster.recurrence >= MIN_REPLAY_RECURRENCE || cluster.sources.length >= 2;
