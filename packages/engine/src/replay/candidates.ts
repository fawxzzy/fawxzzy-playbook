import fs from 'node:fs';
import path from 'node:path';
import type {
  MemoryCandidateKind,
  MemoryReplayCandidate,
  MemoryReplayCandidateProvenance,
  MemoryReplayResult,
  MemoryReplaySalienceFactors,
  MemoryReplaySourceId,
  MemoryReplaySourcesBlock,
  SessionReplayEvidenceArtifact
} from '../schema/memoryReplay.js';
import { buildSessionReplayEvidence } from '../memory/index.js';
import type { SessionReplayEvidence } from '../memory/types.js';
import { decideAdmission, readCurrentMemoryPressureBand, toAdmissionKey } from '../memory/admission.js';
import { readKnowledgePromotionReplaySource } from './sourceKnowledgePromotions.js';
import { readLearnDraftReplaySource } from './sourceLearnDraft.js';
import { readNoteLessonReplaySource, summarizeNoteLessonGroup } from './sourceNoteLessons.js';
import { readRepositoryEventReplaySource, summarizeRepositoryEventGroup } from './sourceRepositoryEvents.js';
import { MEMORY_INDEX_RELATIVE_PATH, readTemporalReplaySource } from './sourceTemporal.js';
import { compareText, sanitizeReplayText, stableReplayHash } from './text.js';
import {
  MAX_PROVENANCE_PER_CANDIDATE,
  MAX_REPLAY_CANDIDATES,
  MIN_REPLAY_RECURRENCE,
  REPLAY_SOURCE_ORDER,
  clusterReplayUnits,
  passesReplayGate,
  type ReplayCluster,
  type ReplaySeverity,
  type ReplaySourceRead,
  type ReplayUnit
} from './units.js';

export const REPLAY_CANDIDATES_RELATIVE_PATH = '.playbook/memory/replay-candidates.json' as const;
export const MEMORY_CANDIDATES_RELATIVE_PATH = '.playbook/memory/candidates.json' as const;

export type ReplayCandidatesArtifact = MemoryReplayResult & {
  kind: 'playbook-replay-candidates';
  candidateOnly: true;
  authority: {
    mutation: 'read-only';
    promotion: 'review-required';
  };
  sources: MemoryReplaySourcesBlock;
  replayEvidence: SessionReplayEvidenceArtifact;
};

/** Every source the funnel reads, in a fixed order. Each reader skips and reports what it cannot read. */
const SOURCE_READERS: Array<(projectRoot: string) => ReplaySourceRead> = [
  readNoteLessonReplaySource,
  readTemporalReplaySource,
  readRepositoryEventReplaySource,
  readKnowledgePromotionReplaySource,
  readLearnDraftReplaySource
];

/** Group summaries for sources whose units carry no summary text of their own. */
const GROUP_SUMMARIZERS: Partial<Record<ReplayUnit['source'], (units: ReplayUnit[]) => string>> = {
  'note-lessons': summarizeNoteLessonGroup,
  'repository-events': summarizeRepositoryEventGroup
};

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const levelWeight: Record<ReplaySeverity, number> = { low: 1, medium: 3, high: 6, unknown: 2 };

const scoreCluster = (cluster: ReplayCluster): MemoryReplaySalienceFactors => ({
  severity: Math.max(...cluster.units.map((unit) => levelWeight[unit.severity])),
  recurrenceCount: clamp(cluster.units.reduce((sum, unit) => sum + unit.recurrenceWeight, 0), 1, 10),
  blastRadius: clamp(Math.max(...cluster.units.map((unit) => unit.blastRadius)), 1, 10),
  crossModuleSpread: clamp(Math.max(new Set(cluster.units.flatMap((unit) => unit.modules)).size, cluster.sources.length), 1, 10),
  ownershipDocsGap: clamp(cluster.units.reduce((sum, unit) => sum + unit.ownershipDocsGap, 0), 0, 10),
  novelSuccessfulRemediationSignal: cluster.units.some((unit) => unit.novelSuccessfulRemediationSignal > 0) ? 1 : 0
});

const computeSalienceScore = (factors: MemoryReplaySalienceFactors): number => Number((
  factors.severity * 1.4 +
  factors.recurrenceCount * 1.2 +
  factors.blastRadius * 1.1 +
  factors.crossModuleSpread * 1.0 +
  factors.ownershipDocsGap * 0.8 +
  factors.novelSuccessfulRemediationSignal * 1.3
).toFixed(3));

const chooseCandidateKind = (factors: MemoryReplaySalienceFactors): MemoryCandidateKind => {
  if (factors.ownershipDocsGap > 0) return 'open_question';
  if (factors.novelSuccessfulRemediationSignal > 0) return 'pattern';
  if (factors.severity >= 6 || factors.blastRadius >= 7) return 'failure_mode';
  if (factors.recurrenceCount >= 4 && factors.crossModuleSpread <= 2) return 'invariant';
  return 'decision';
};

const dominantValue = <T extends string>(values: T[]): T | null => {
  if (values.length === 0) return null;
  const counts = new Map<T, number>();
  values.forEach((value) => counts.set(value, (counts.get(value) ?? 0) + 1));
  return [...counts.entries()].sort((a, b) => (b[1] - a[1]) || compareText(a[0], b[0]))[0]?.[0] ?? null;
};

const readPriorCandidates = (projectRoot: string): MemoryReplayCandidate[] => {
  const outPath = path.join(projectRoot, MEMORY_CANDIDATES_RELATIVE_PATH);
  if (!fs.existsSync(outPath)) return [];
  try {
    const prior = JSON.parse(fs.readFileSync(outPath, 'utf8')) as Partial<MemoryReplayResult>;
    return Array.isArray(prior.candidates) ? prior.candidates : [];
  } catch {
    return [];
  }
};

const buildSupersession = (clusterKey: string, candidateId: string, priorCandidates: MemoryReplayCandidate[]): MemoryReplayCandidate['supersession'] => {
  const lineage = priorCandidates.filter((candidate) => candidate.fingerprint === clusterKey).map((candidate) => candidate.candidateId);
  const supersedesCandidateIds = [...new Set(lineage)].sort(compareText).filter((priorId) => priorId !== candidateId);
  return { evolutionOrdinal: supersedesCandidateIds.length + 1, priorCandidateIds: supersedesCandidateIds, supersedesCandidateIds };
};

/** Round-robin across sources so a large event cluster cannot crowd the other sources out of provenance. */
const selectProvenance = (cluster: ReplayCluster): MemoryReplayCandidateProvenance[] => {
  const perSource = cluster.sources.map((source) => cluster.units.filter((unit) => unit.source === source));
  const picked = new Set<ReplayUnit>();
  for (let round = 0; picked.size < MAX_PROVENANCE_PER_CANDIDATE; round += 1) {
    const before = picked.size;
    for (const units of perSource) {
      if (round < units.length && picked.size < MAX_PROVENANCE_PER_CANDIDATE) picked.add(units[round]);
    }
    if (picked.size === before) break;
  }
  return cluster.units
    .filter((unit) => picked.has(unit))
    .map((unit) => ({ eventId: unit.unitId, sourcePath: unit.sourcePath, fingerprint: unit.groupKey, runId: unit.runId }));
};

const describeSources = (cluster: ReplayCluster): string =>
  cluster.sources.map((source) => `${source} (${cluster.units.filter((unit) => unit.source === source).length})`).join(', ');

const toCandidate = (cluster: ReplayCluster, priorCandidates: MemoryReplayCandidate[]): MemoryReplayCandidate => {
  const salienceFactors = scoreCluster(cluster);
  const representative = cluster.groups[0];
  // Lead = first unit of the representative source in stable (path, id) order, not the first by hash.
  const representativeUnits = cluster.units.filter((unit) => unit.source === representative.source);
  const lead = representativeUnits[0];
  const candidateId = stableReplayHash(cluster.key);
  const kind = dominantValue(representative.units.map((unit) => unit.kind).filter((value): value is MemoryCandidateKind => value !== null)) ?? chooseCandidateKind(salienceFactors);
  const module = dominantValue(representative.units.flatMap((unit) => unit.modules)) ?? (lead.module || dominantValue(cluster.units.flatMap((unit) => unit.modules)) || 'unknown-module');
  const ruleId = dominantValue(representative.units.flatMap((unit) => unit.ruleIds)) ?? (lead.ruleId || dominantValue(cluster.units.flatMap((unit) => unit.ruleIds)) || 'unknown-rule');
  const timestamps = cluster.units.map((unit) => unit.createdAt).filter((value): value is string => value !== null);
  const lastSeenAt = timestamps.length > 0 ? timestamps.reduce((latest, value) => (Date.parse(value) > Date.parse(latest) ? value : latest), new Date(0).toISOString()) : undefined;
  const baseSummary = GROUP_SUMMARIZERS[representative.source]?.(representativeUnits) || lead.summary || `${cluster.units.length} replayed memory events for fingerprint ${cluster.key}.`;
  const summary = cluster.sources.length > 1 ? `${baseSummary} Joined sources: ${describeSources(cluster)}.` : baseSummary;

  return {
    candidateId,
    kind,
    source: representative.source,
    sources: [...cluster.sources],
    title: sanitizeReplayText(lead.title || `${kind.replace('_', ' ')}: ${ruleId}`),
    summary: sanitizeReplayText(summary),
    clusterKey: cluster.key,
    salienceScore: computeSalienceScore(salienceFactors),
    salienceFactors,
    fingerprint: cluster.key,
    module,
    ruleId,
    failureShape: lead.failureShape || cluster.key,
    eventCount: cluster.units.length,
    provenance: selectProvenance(cluster),
    ...(lastSeenAt ? { lastSeenAt } : {}),
    supersession: buildSupersession(cluster.key, candidateId, priorCandidates)
  };
};

const sortCandidates = (candidates: MemoryReplayCandidate[]): MemoryReplayCandidate[] =>
  [...candidates].sort((left, right) => (right.salienceScore - left.salienceScore) || compareText(left.clusterKey, right.clusterKey));

const writeArtifact = (projectRoot: string, relativePath: string, payload: unknown): void => {
  const outPath = path.join(projectRoot, relativePath);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
};

const buildSourcesBlock = (reads: ReplaySourceRead[]): MemoryReplaySourcesBlock =>
  Object.fromEntries(REPLAY_SOURCE_ORDER.map((source) => {
    const read = reads.find((entry) => entry.source === source);
    if (!read) throw new Error(`playbook memory replay: no reader registered for source ${source}`);
    return [source, read.report];
  })) as MemoryReplaySourcesBlock;

const countEvents = (reads: ReplaySourceRead[], sources: MemoryReplaySourceId[]): number =>
  reads.filter((read) => sources.includes(read.source)).reduce((total, read) => total + read.report.unitsFound + read.report.unitsIgnored, 0);

/**
 * A cluster made only of execution outcomes with no failed check carries no cause (`outcome:partial`,
 * `outcome:failure`): it says something went wrong, not what. It never becomes a candidate.
 */
const isCauselessCluster = (cluster: ReplayCluster): boolean =>
  cluster.units.every((unit) => unit.source === 'repository-events' && unit.failureShape.startsWith('outcome:'));

/**
 * Single replay funnel: every evidence source -> deterministic clusters -> recurrence/multi-source gate
 * -> salience-ranked, capped candidates. Read-only over its inputs; promotion stays human-only.
 */
export const buildReplayCandidatesArtifact = (projectRoot: string): ReplayCandidatesArtifact => {
  const reads = SOURCE_READERS.map((reader) => reader(projectRoot));
  const units = reads.flatMap((read) => read.units);
  const clusters = clusterReplayUnits(units);
  const gated = clusters.filter(passesReplayGate);
  const causeless = gated.filter(isCauselessCluster);
  const passing = gated.filter((cluster) => !isCauselessCluster(cluster));
  const below = clusters.filter((cluster) => !passesReplayGate(cluster));
  const priorCandidates = readPriorCandidates(projectRoot);
  const ranked = sortCandidates(passing.map((cluster) => toCandidate(cluster, priorCandidates)));
  const candidates = ranked.slice(0, MAX_REPLAY_CANDIDATES);

  const temporalUnits = reads.find((read) => read.source === 'temporal-events')?.units ?? [];
  const replayEvidence: SessionReplayEvidence = buildSessionReplayEvidence(temporalUnits.map((unit) => ({
    eventId: unit.unitId,
    sourcePath: unit.sourcePath,
    fingerprint: unit.groupKey,
    runId: null,
    scope: { modules: unit.modules, ruleIds: unit.ruleIds }
  })));

  return {
    schemaVersion: '1.0',
    kind: 'playbook-replay-candidates',
    command: 'memory-replay',
    sourceIndex: MEMORY_INDEX_RELATIVE_PATH,
    generatedAt: new Date(0).toISOString(),
    candidateOnly: true,
    authority: {
      mutation: 'read-only',
      promotion: 'review-required'
    },
    totalEvents: countEvents(reads, ['temporal-events', 'repository-events']),
    clustersEvaluated: clusters.length,
    sources: buildSourcesBlock(reads),
    threshold: {
      minRecurrence: MIN_REPLAY_RECURRENCE,
      maxCandidates: MAX_REPLAY_CANDIDATES,
      belowThresholdClusters: below.length,
      belowThresholdUnits: below.reduce((total, cluster) => total + cluster.units.length, 0),
      overCapClusters: Math.max(0, ranked.length - candidates.length),
      excludedCauselessClusters: causeless.length,
      excludedCauselessUnits: causeless.reduce((total, cluster) => total + cluster.units.length, 0)
    },
    candidates,
    replayEvidence: replayEvidence as SessionReplayEvidenceArtifact
  };
};

const withoutAdmission = (value: unknown): string => {
  if (!value || typeof value !== 'object') return '';
  return JSON.stringify(Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([key]) => key !== 'admission')));
};

/** 1 when the stored queue already holds exactly this replay result (ignoring the admission block), else 0. */
const countIdenticalStoredQueue = (projectRoot: string, artifact: ReplayCandidatesArtifact): number => {
  const storedPath = path.join(projectRoot, MEMORY_CANDIDATES_RELATIVE_PATH);
  if (!fs.existsSync(storedPath)) return 0;
  try {
    return withoutAdmission(JSON.parse(fs.readFileSync(storedPath, 'utf8'))) === withoutAdmission(artifact) ? 1 : 0;
  } catch {
    return 0;
  }
};

/**
 * Builds the replay result, asks memory-pressure admission whether to rewrite the queue, and acts on the answer:
 * only 'admit' writes. A replay with candidates is high signal (always admitted); an empty replay is low signal, so
 * it is deduped/rolled up when the stored queue is identical (warm/pressure band) and skipped in the critical band.
 */
export const replayMemoryToCandidates = (projectRoot: string): ReplayCandidatesArtifact => {
  const built = buildReplayCandidatesArtifact(projectRoot);
  const hasCandidates = built.candidates.length > 0;
  const decision = decideAdmission({
    band: readCurrentMemoryPressureBand(projectRoot),
    isCanonical: false,
    isReviewCritical: false,
    isHighSignal: hasCandidates,
    isLowSignal: !hasCandidates,
    duplicateCount: countIdenticalStoredQueue(projectRoot, built),
    admissionKey: toAdmissionKey({ channel: 'replay-candidates', kind: built.kind, payload: { totalEvents: built.totalEvents, candidates: built.candidates.length } })
  });
  const written = decision.action === 'admit';
  const artifact: ReplayCandidatesArtifact = {
    ...built,
    admission: { band: decision.band, action: decision.action, reason: decision.reason, written }
  };
  if (written) {
    writeArtifact(projectRoot, REPLAY_CANDIDATES_RELATIVE_PATH, artifact);
    writeArtifact(projectRoot, MEMORY_CANDIDATES_RELATIVE_PATH, artifact);
  }
  return artifact;
};
