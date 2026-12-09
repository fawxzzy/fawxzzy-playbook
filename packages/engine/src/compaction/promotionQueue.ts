import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PatternCompactionArtifact } from './compactPatterns.js';
import { scorePatternCandidate } from './scorePatternCandidate.js';
import type { AttractorScoreBreakdown } from './scorePatternCandidate.js';
import type { PatternConvergenceArtifact, PatternConvergenceCluster } from '../learning/patternConvergence.js';
import { PATTERN_CONVERGENCE_RELATIVE_PATH } from '../learning/patternConvergence.js';
import { lookupPromotedMemoryKnowledge } from '../memory/inspection.js';
import { promoteMemoryCandidate } from '../memory/knowledge.js';
import { readPromotedPatternsView } from './promotedPatternsView.js';
import type { MemoryReplayCandidate, MemoryReplayResult } from '../schema/memoryReplay.js';

export type ConvergencePrioritySuggestion = {
  proposalOnly: true;
  suggestedPriority: 'low' | 'medium' | 'high';
  convergenceConfidence: number;
  weightedScore: number;
  weightingFactors: {
    basePromotionScore: number;
    convergenceConfidence: number;
    convergenceMemberCount: number;
    clusterMatch: boolean;
  };
  provenance: {
    convergenceArtifact: typeof PATTERN_CONVERGENCE_RELATIVE_PATH;
    matchStrategy: 'member-id-first-then-metadata-token-overlap';
    consideredClusters: number;
  };
  rationale: string;
  matchedClusterId: string | null;
};

type CandidatePattern = {
  id: string;
  sourcePatternId: string;
  canonicalPatternName: string;
  whyItExists: string;
  examples: string[];
  confidence: number;
  reusableEngineeringMeaning: string;
  recurrenceCount: number;
  repoSurfaceBreadth: number;
  remediationUsefulness: number;
  canonicalClarity: number;
  falsePositiveRisk: number;
  promotionScore: number;
  attractorScoreBreakdown: AttractorScoreBreakdown;
  convergencePrioritySuggestion: ConvergencePrioritySuggestion;
  stage: 'candidate' | 'review';
};

type PromotionDecision = {
  candidateId: string;
  decision: 'approve' | 'reject';
  decidedBy: 'human-reviewed-local';
  decidedAt: string;
  rationale: string;
};

type PromotionReviewRecord = {
  candidateId: string;
  canonicalPatternName: string;
  whyItExists: string;
  examples: string[];
  confidence: number;
  reusableEngineeringMeaning: string;
  decision: PromotionDecision;
};

type PromotedPattern = {
  id: string;
  sourceCandidateId: string;
  canonicalPatternName: string;
  whyItExists: string;
  examples: string[];
  confidence: number;
  reusableEngineeringMeaning: string;
  promotedAt: string;
  reviewRecord: PromotionReviewRecord;
};

const REVIEW_QUEUE_RELATIVE_PATH = '.playbook/pattern-review-queue.json' as const;
const PROMOTED_PATTERNS_RELATIVE_PATH = '.playbook/patterns-promoted.json' as const;
const REVIEW_DECISIONS_RELATIVE_PATH = '.playbook/pattern-review-decisions.json' as const;
const DOCTRINE_CANDIDATES_RELATIVE_PATH = '.playbook/doctrine-candidates.json' as const;
// Canonical promoted store shared with `memory promote`; `patterns list`, `ask|explain|query --with-memory` read it.
const PATTERN_KNOWLEDGE_RELATIVE_PATH = '.playbook/memory/knowledge/patterns.json' as const;
const MEMORY_CANDIDATES_RELATIVE_PATH = '.playbook/memory/candidates.json' as const;
const CANONICAL_CANDIDATE_PREFIX = 'pattern-review:' as const;
const MIN_RECURRENCE_FOR_REVIEW = 2;
const MIN_SCORE_FOR_REVIEW = 0.55;

const DOCTRINE_MIN_STRENGTH = 0.85;
const DOCTRINE_MIN_EVIDENCE_REFS = 3;
const DOCTRINE_MIN_INSTANCES = 3;
const DOCTRINE_MIN_OUTCOME_CONFIDENCE = 0.6;

export type PatternReviewQueueArtifact = {
  schemaVersion: '1.0';
  kind: 'playbook-pattern-review-queue';
  generatedAt: string;
  candidates: CandidatePattern[];
};

export type PatternReviewDecisionEntry = PromotionReviewRecord & {
  sourcePatternId: string;
  evidenceFingerprint: string;
};

// Append-only decision log. Intentionally not a registered contract schema; entries are kept in recorded order.
export type PatternReviewDecisionsArtifact = {
  schemaVersion: '1.0';
  kind: 'playbook-pattern-review-decisions';
  decisions: PatternReviewDecisionEntry[];
};

export type PromotedPatternsArtifact = {
  schemaVersion: '1.0';
  kind: 'playbook-promoted-patterns';
  promotedPatterns: PromotedPattern[];
  /** Present only when legacy `.playbook/patterns-promoted.json` entries were read as a fallback. */
  deprecation?: string;
};

export type DoctrineCandidate = {
  candidateId: string;
  sourcePatternId: string;
  title: string;
  guidance: string;
  metrics: {
    strength: number;
    evidence_refs: number;
    instances: number;
    outcome_confidence: number;
  };
  evidenceRefs: string[];
  reviewState: 'review_required';
};

export type DoctrineCandidatesArtifact = {
  schemaVersion: '1.0';
  kind: 'playbook-doctrine-candidates';
  generatedAt: string;
  promotionCriteria: {
    strength: number;
    evidence_refs: number;
    instances: number;
    outcome_confidence: number;
  };
  reviewOnly: true;
  candidates: DoctrineCandidate[];
};

const readJsonIfExists = <T>(filePath: string): T | null => {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
};

const readConvergenceArtifactIfPresent = (repoRoot?: string): PatternConvergenceArtifact | null => {
  if (!repoRoot) return null;
  const artifactPath = path.join(repoRoot, PATTERN_CONVERGENCE_RELATIVE_PATH);
  return readJsonIfExists<PatternConvergenceArtifact>(artifactPath);
};

const toCanonicalPatternName = (id: string): string => id.replace(/_/g, ' ').toLowerCase();

const buildWhyItExists = (patternId: string, recurrenceCount: number): string =>
  `Pattern ${patternId} recurs ${recurrenceCount} times across deterministic compaction inputs and warrants explicit review before durable promotion.`;

const buildReusableMeaning = (patternId: string): string =>
  `Reusable engineering meaning: ${patternId} captures a recurring remediation and governance signal that can guide future deterministic analysis.`;

const normalizeForMatch = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

const toCandidateId = (patternId: string): string => `candidate-${normalizeForMatch(patternId)}`;

const tokenize = (value: string): string[] =>
  normalizeForMatch(value)
    .split('-')
    .filter((token) => token.length > 2);

const findBestConvergenceCluster = (patternId: string, clusters: PatternConvergenceCluster[]): PatternConvergenceCluster | null => {
  const normalizedPatternId = normalizeForMatch(patternId);
  const expectedCandidateId = toCandidateId(patternId);
  const patternTokens = tokenize(patternId);

  return [...clusters]
    .map((cluster) => {
      const exactMemberMatch = cluster.members.some((member) => {
        const normalizedMemberId = normalizeForMatch(member.id);
        return (
          normalizedMemberId === normalizedPatternId ||
          normalizedMemberId === normalizeForMatch(expectedCandidateId) ||
          normalizedMemberId.endsWith(`-${normalizedPatternId}`)
        );
      });

      const clusterText = `${cluster.clusterId} ${cluster.intent} ${cluster.constraint_class} ${cluster.resolution_strategy}`.toLowerCase();
      const tokenOverlapScore = patternTokens.filter((token) => clusterText.includes(token)).length;

      return {
        cluster,
        rank: exactMemberMatch ? 10_000 + tokenOverlapScore : tokenOverlapScore
      };
    })
    .sort((left, right) => right.rank - left.rank || left.cluster.clusterId.localeCompare(right.cluster.clusterId))[0]
    ?.cluster ?? null;
};

const buildConvergencePrioritySuggestion = (patternId: string, promotionScore: number, clusters: PatternConvergenceCluster[]): ConvergencePrioritySuggestion => {
  const matchedCluster = findBestConvergenceCluster(patternId, clusters);
  const convergenceConfidence = matchedCluster?.convergence_confidence ?? 0;
  const convergenceMemberCount = matchedCluster?.members.length ?? 0;
  const weightedScore = Number((promotionScore * 0.8 + convergenceConfidence * 0.2).toFixed(4));
  const suggestedPriority = weightedScore >= 0.8 ? 'high' : weightedScore >= 0.65 ? 'medium' : 'low';

  return {
    proposalOnly: true,
    suggestedPriority,
    convergenceConfidence: Number(convergenceConfidence.toFixed(4)),
    weightedScore,
    weightingFactors: {
      basePromotionScore: Number(promotionScore.toFixed(4)),
      convergenceConfidence: Number(convergenceConfidence.toFixed(4)),
      convergenceMemberCount,
      clusterMatch: Boolean(matchedCluster)
    },
    provenance: {
      convergenceArtifact: PATTERN_CONVERGENCE_RELATIVE_PATH,
      matchStrategy: 'member-id-first-then-metadata-token-overlap',
      consideredClusters: clusters.length
    },
    rationale: matchedCluster
      ? `Proposal-only weighting: convergence cluster ${matchedCluster.clusterId} contributes advisory priority signal without changing promotion confidence or lifecycle state.`
      : 'Proposal-only weighting: no convergence cluster match found; base promotion score remains the primary advisory input.',
    matchedClusterId: matchedCluster?.clusterId ?? null
  };
};

const toEvidenceFingerprint = (candidate: { examples: string[]; recurrenceCount: number }): string =>
  createHash('sha256')
    .update(JSON.stringify({ examples: [...candidate.examples].sort(), recurrenceCount: candidate.recurrenceCount }))
    .digest('hex');

export const readPatternReviewDecisions = (repoRoot: string): PatternReviewDecisionsArtifact =>
  readJsonIfExists<PatternReviewDecisionsArtifact>(path.join(repoRoot, REVIEW_DECISIONS_RELATIVE_PATH)) ?? {
    schemaVersion: '1.0',
    kind: 'playbook-pattern-review-decisions',
    decisions: []
  };

const appendPatternReviewDecision = (repoRoot: string, entry: PatternReviewDecisionEntry): void => {
  const existing = readPatternReviewDecisions(repoRoot);
  const outputPath = path.join(repoRoot, REVIEW_DECISIONS_RELATIVE_PATH);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify({ ...existing, decisions: [...existing.decisions, entry] }, null, 2)}
`, 'utf8');
};

// A candidate stays suppressed only while its latest recorded decision is a rejection made against identical evidence.
const buildRejectedFingerprintIndex = (repoRoot?: string): Map<string, string> => {
  const rejected = new Map<string, string>();
  if (!repoRoot) return rejected;
  for (const entry of readPatternReviewDecisions(repoRoot).decisions) {
    if (entry.decision.decision === 'reject') rejected.set(entry.candidateId, entry.evidenceFingerprint);
    else rejected.delete(entry.candidateId);
  }
  return rejected;
};

export const buildPatternReviewQueue = (
  patternsArtifact: PatternCompactionArtifact,
  generatedAt?: string,
  options?: { repoRoot?: string }
): PatternReviewQueueArtifact => {
  const convergenceArtifact = readConvergenceArtifactIfPresent(options?.repoRoot);
  const convergenceClusters = convergenceArtifact?.clusters ?? [];
  const rejectedFingerprints = buildRejectedFingerprintIndex(options?.repoRoot);
  const candidates = patternsArtifact.patterns
    .map((pattern): CandidatePattern | null => {
      const score = scorePatternCandidate(pattern);
      if (score.recurrenceCount < MIN_RECURRENCE_FOR_REVIEW || score.promotionScore < MIN_SCORE_FOR_REVIEW) {
        return null;
      }

      return {
        id: `candidate-${pattern.id.toLowerCase()}`,
        sourcePatternId: pattern.id,
        canonicalPatternName: toCanonicalPatternName(pattern.id),
        whyItExists: buildWhyItExists(pattern.id, score.recurrenceCount),
        examples: pattern.examples,
        confidence: Number(score.confidence.toFixed(4)),
        reusableEngineeringMeaning: buildReusableMeaning(pattern.id),
        recurrenceCount: score.recurrenceCount,
        repoSurfaceBreadth: Number(score.repoSurfaceBreadth.toFixed(4)),
        remediationUsefulness: Number(score.remediationUsefulness.toFixed(4)),
        canonicalClarity: Number(score.canonicalClarity.toFixed(4)),
        falsePositiveRisk: Number(score.falsePositiveRisk.toFixed(4)),
        promotionScore: Number(score.promotionScore.toFixed(4)),
        attractorScoreBreakdown: score.attractorScoreBreakdown,
        convergencePrioritySuggestion: buildConvergencePrioritySuggestion(pattern.id, score.promotionScore, convergenceClusters),
        stage: 'review'
      };
    })
    .filter((entry): entry is CandidatePattern => entry !== null)
    .filter((entry) => rejectedFingerprints.get(entry.id) !== toEvidenceFingerprint(entry))
    .sort(
      (left, right) =>
        right.convergencePrioritySuggestion.weightedScore - left.convergencePrioritySuggestion.weightedScore ||
        right.promotionScore - left.promotionScore ||
        left.id.localeCompare(right.id)
    );

  return {
    schemaVersion: '1.0',
    kind: 'playbook-pattern-review-queue',
    generatedAt: generatedAt ?? new Date().toISOString(),
    candidates
  };
};

export const writePatternReviewQueue = (repoRoot: string, artifact: PatternReviewQueueArtifact): string => {
  const outputPath = path.join(repoRoot, REVIEW_QUEUE_RELATIVE_PATH);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
  return outputPath;
};

export const buildDoctrineCandidatesArtifact = (queue: PatternReviewQueueArtifact): DoctrineCandidatesArtifact => {
  const candidates: DoctrineCandidate[] = queue.candidates
    .filter((candidate) => {
      const strength = candidate.attractorScoreBreakdown.attractor_score;
      const evidenceRefs = candidate.examples.length;
      const instances = candidate.recurrenceCount;
      const outcomeConfidence = candidate.confidence;

      return (
        strength >= DOCTRINE_MIN_STRENGTH &&
        evidenceRefs >= DOCTRINE_MIN_EVIDENCE_REFS &&
        instances >= DOCTRINE_MIN_INSTANCES &&
        outcomeConfidence >= DOCTRINE_MIN_OUTCOME_CONFIDENCE
      );
    })
    .map((candidate) => ({
      candidateId: candidate.id,
      sourcePatternId: candidate.sourcePatternId,
      title: candidate.canonicalPatternName,
      guidance: candidate.reusableEngineeringMeaning,
      metrics: {
        strength: candidate.attractorScoreBreakdown.attractor_score,
        evidence_refs: candidate.examples.length,
        instances: candidate.recurrenceCount,
        outcome_confidence: candidate.confidence
      },
      evidenceRefs: [...candidate.examples],
      reviewState: 'review_required' as const
    }))
    .sort((left, right) => right.metrics.strength - left.metrics.strength || left.candidateId.localeCompare(right.candidateId));

  return {
    schemaVersion: '1.0',
    kind: 'playbook-doctrine-candidates',
    generatedAt: queue.generatedAt,
    promotionCriteria: {
      strength: DOCTRINE_MIN_STRENGTH,
      evidence_refs: DOCTRINE_MIN_EVIDENCE_REFS,
      instances: DOCTRINE_MIN_INSTANCES,
      outcome_confidence: DOCTRINE_MIN_OUTCOME_CONFIDENCE
    },
    reviewOnly: true,
    candidates
  };
};

export const writeDoctrineCandidatesArtifact = (repoRoot: string, artifact: DoctrineCandidatesArtifact): string => {
  const outputPath = path.join(repoRoot, DOCTRINE_CANDIDATES_RELATIVE_PATH);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
  return outputPath;
};

export const readPatternReviewQueue = (repoRoot: string): PatternReviewQueueArtifact => {
  const filePath = path.join(repoRoot, REVIEW_QUEUE_RELATIVE_PATH);
  const artifact = readJsonIfExists<PatternReviewQueueArtifact>(filePath);
  if (!artifact) {
    throw new Error('playbook query pattern-review: missing artifact at .playbook/pattern-review-queue.json. Run "playbook verify" first.');
  }
  return artifact;
};

// Derived from the canonical store (.playbook/memory/knowledge/patterns.json); legacy patterns-promoted.json is a
// read-only fallback that adds a one-line `deprecation` note. Nothing writes patterns-promoted.json any more.
export const readPromotedPatterns = (repoRoot: string): PromotedPatternsArtifact => readPromotedPatternsView(repoRoot);

type CanonicalPatternSource = {
  reviewCandidateId: string;
  sourcePatternId: string;
  canonicalPatternName: string;
  reusableEngineeringMeaning: string;
  examples: string[];
  confidence: number;
  evidenceFingerprint: string;
};

const toCanonicalMemoryCandidate = (source: CanonicalPatternSource): MemoryReplayCandidate => {
  const evidence = source.examples.slice(0, 3);
  return {
    candidateId: `${CANONICAL_CANDIDATE_PREFIX}${source.reviewCandidateId}:${source.evidenceFingerprint.slice(0, 12)}`,
    kind: 'pattern',
    title: source.canonicalPatternName,
    summary: evidence.length > 0 ? `${source.reusableEngineeringMeaning} Evidence: ${evidence.join('; ')}` : source.reusableEngineeringMeaning,
    clusterKey: `${CANONICAL_CANDIDATE_PREFIX}${source.sourcePatternId}`,
    salienceScore: source.confidence,
    salienceFactors: {
      severity: 0,
      recurrenceCount: source.examples.length,
      blastRadius: 0,
      crossModuleSpread: 0,
      ownershipDocsGap: 0,
      novelSuccessfulRemediationSignal: 0
    },
    // Stable per source pattern so a re-approval on changed evidence supersedes the earlier canonical entry.
    fingerprint: createHash('sha256').update(`${CANONICAL_CANDIDATE_PREFIX}${source.sourcePatternId}`).digest('hex'),
    module: 'pattern-review',
    ruleId: source.sourcePatternId,
    failureShape: source.canonicalPatternName,
    eventCount: source.examples.length,
    provenance: [
      {
        eventId: source.reviewCandidateId,
        sourcePath: REVIEW_QUEUE_RELATIVE_PATH,
        fingerprint: source.evidenceFingerprint,
        runId: null
      }
    ],
    supersession: { evolutionOrdinal: 0, priorCandidateIds: [], supersedesCandidateIds: [] }
  };
};

const readMemoryCandidatesForStaging = (candidatesPath: string, originalBytes: Buffer | null): MemoryReplayResult => {
  if (!originalBytes) {
    return {
      schemaVersion: '1.0',
      command: 'memory-replay',
      sourceIndex: '.playbook/memory/index.json',
      generatedAt: new Date(0).toISOString(),
      totalEvents: 0,
      clustersEvaluated: 0,
      candidates: []
    };
  }
  let parsed: MemoryReplayResult;
  try {
    parsed = JSON.parse(originalBytes.toString('utf8')) as MemoryReplayResult;
  } catch {
    throw new Error(`playbook patterns promote: cannot land approved pattern; invalid JSON at ${MEMORY_CANDIDATES_RELATIVE_PATH}.`);
  }
  if (!parsed || !Array.isArray(parsed.candidates)) {
    throw new Error(`playbook patterns promote: cannot land approved pattern; invalid replay artifact at ${candidatesPath}.`);
  }
  return parsed;
};

// Lands an approved review-queue pattern in the canonical knowledge store through the memory knowledge writer.
// The writer only promotes from `.playbook/memory/candidates.json`, so the candidate is staged there and the
// original artifact is restored byte-for-byte (or removed when it did not exist) afterwards.
const landPatternInCanonicalStore = (repoRoot: string, source: CanonicalPatternSource): void => {
  const staged = toCanonicalMemoryCandidate(source);
  const alreadyLanded = lookupPromotedMemoryKnowledge(repoRoot, { kind: 'pattern', includeSuperseded: true }).some(
    (entry) => entry.candidateId === staged.candidateId
  );
  if (alreadyLanded) return;

  const candidatesPath = path.join(repoRoot, MEMORY_CANDIDATES_RELATIVE_PATH);
  const originalBytes = fs.existsSync(candidatesPath) ? fs.readFileSync(candidatesPath) : null;
  const base = readMemoryCandidatesForStaging(MEMORY_CANDIDATES_RELATIVE_PATH, originalBytes);
  fs.mkdirSync(path.dirname(candidatesPath), { recursive: true });
  try {
    const stagedArtifact: MemoryReplayResult = {
      ...base,
      candidates: [...base.candidates.filter((entry) => entry.candidateId !== staged.candidateId), staged]
    };
    fs.writeFileSync(candidatesPath, `${JSON.stringify(stagedArtifact, null, 2)}\n`, 'utf8');
    promoteMemoryCandidate(repoRoot, staged.candidateId);
  } finally {
    if (originalBytes) {
      fs.writeFileSync(candidatesPath, originalBytes);
    } else {
      fs.rmSync(candidatesPath, { force: true });
    }
  }
};

export const findCanonicalPatternKnowledge = (
  repoRoot: string,
  reviewCandidateId: string
): { artifactPath: typeof PATTERN_KNOWLEDGE_RELATIVE_PATH; knowledgeId: string } | null => {
  const match = lookupPromotedMemoryKnowledge(repoRoot, { kind: 'pattern' }).find(
    (entry) =>
      entry.status === 'active' &&
      entry.provenance.some((provenance) => provenance.eventId === reviewCandidateId && provenance.sourcePath === REVIEW_QUEUE_RELATIVE_PATH)
  );
  return match ? { artifactPath: PATTERN_KNOWLEDGE_RELATIVE_PATH, knowledgeId: match.knowledgeId } : null;
};

// A rerun of an approval whose candidate already left the queue: re-land it if the canonical entry is missing but a
// legacy patterns-promoted.json still lists it, and return the stored review record without appending another
// decision. A retired or superseded canonical entry, or an approval with neither store holding it, fails with a
// message naming the entry and the store instead of the generic unknown-id error.
const replayRecordedApproval = (repoRoot: string, reviewCandidateId: string): PromotionReviewRecord | null => {
  const recorded = readPatternReviewDecisions(repoRoot).decisions.filter((entry) => entry.candidateId === reviewCandidateId);
  const latest = recorded[recorded.length - 1];
  if (!latest || latest.decision.decision !== 'approve') return null;
  const isPromoted = readPromotedPatterns(repoRoot).promotedPatterns.some((entry) => entry.sourceCandidateId === reviewCandidateId);
  if (!isPromoted) {
    const decided = lookupPromotedMemoryKnowledge(repoRoot, { kind: 'pattern', includeSuperseded: true }).find((entry) =>
      entry.provenance.some((provenance) => provenance.eventId === reviewCandidateId && provenance.sourcePath === REVIEW_QUEUE_RELATIVE_PATH)
    );
    if (decided) {
      throw new Error(
        `playbook patterns promote: candidate "${reviewCandidateId}" was approved earlier, but its canonical entry ${decided.knowledgeId} in ${PATTERN_KNOWLEDGE_RELATIVE_PATH} is ${decided.status}; a retired or superseded entry is not re-promoted by a rerun.`
      );
    }
    throw new Error(
      `playbook patterns promote: candidate "${reviewCandidateId}" was approved earlier (${REVIEW_DECISIONS_RELATIVE_PATH}), but no entry for it exists in ${PATTERN_KNOWLEDGE_RELATIVE_PATH} and there is no legacy ${PROMOTED_PATTERNS_RELATIVE_PATH} to re-land it from; re-queue it (playbook verify rebuilds ${REVIEW_QUEUE_RELATIVE_PATH}) and approve it again.`
    );
  }

  const { sourcePatternId, evidenceFingerprint, ...reviewRecord } = latest;
  landPatternInCanonicalStore(repoRoot, {
    reviewCandidateId,
    sourcePatternId,
    canonicalPatternName: reviewRecord.canonicalPatternName,
    reusableEngineeringMeaning: reviewRecord.reusableEngineeringMeaning,
    examples: reviewRecord.examples,
    confidence: reviewRecord.confidence,
    evidenceFingerprint
  });
  return reviewRecord;
};

export const promotePatternCandidate = (
  repoRoot: string,
  input: { id: string; decision: 'approve' | 'reject'; rationale?: string; decidedAt?: string }
): PromotionReviewRecord => {
  const queue = readPatternReviewQueue(repoRoot);
  const candidate = queue.candidates.find((entry) => entry.id === input.id);
  if (!candidate) {
    const replayed = input.decision === 'approve' ? replayRecordedApproval(repoRoot, input.id) : null;
    if (replayed) return replayed;
    throw new Error(`playbook patterns promote: unknown candidate id "${input.id}".`);
  }
  const evidenceFingerprint = toEvidenceFingerprint(candidate);

  if (input.decision === 'approve') {
    landPatternInCanonicalStore(repoRoot, {
      reviewCandidateId: candidate.id,
      sourcePatternId: candidate.sourcePatternId,
      canonicalPatternName: candidate.canonicalPatternName,
      reusableEngineeringMeaning: candidate.reusableEngineeringMeaning,
      examples: candidate.examples,
      confidence: candidate.confidence,
      evidenceFingerprint
    });
  }

  const decision: PromotionDecision = {
    candidateId: candidate.id,
    decision: input.decision,
    decidedBy: 'human-reviewed-local',
    decidedAt: input.decidedAt ?? new Date().toISOString(),
    rationale:
      (input.rationale?.trim() || '') ||
      (input.decision === 'approve'
        ? 'Approved through explicit deterministic local review boundary.'
        : 'Rejected through explicit deterministic local review boundary.')
  };

  const reviewRecord: PromotionReviewRecord = {
    candidateId: candidate.id,
    canonicalPatternName: candidate.canonicalPatternName,
    whyItExists: candidate.whyItExists,
    examples: candidate.examples,
    confidence: candidate.confidence,
    reusableEngineeringMeaning: candidate.reusableEngineeringMeaning,
    decision
  };

  appendPatternReviewDecision(repoRoot, {
    ...reviewRecord,
    sourcePatternId: candidate.sourcePatternId,
    evidenceFingerprint
  });

  const remaining = queue.candidates.filter((entry) => entry.id !== input.id);
  writePatternReviewQueue(repoRoot, { ...queue, candidates: remaining });

  // The approval already landed in the canonical store above; the legacy patterns-promoted.json is not written.
  return reviewRecord;
};

export const PATTERN_REVIEW_QUEUE_RELATIVE_PATH = REVIEW_QUEUE_RELATIVE_PATH;
export const PATTERN_REVIEW_DECISIONS_RELATIVE_PATH = REVIEW_DECISIONS_RELATIVE_PATH;
export const PROMOTED_PATTERNS_ARTIFACT_RELATIVE_PATH = PROMOTED_PATTERNS_RELATIVE_PATH;
export const DOCTRINE_CANDIDATES_ARTIFACT_RELATIVE_PATH = DOCTRINE_CANDIDATES_RELATIVE_PATH;
export const PATTERN_KNOWLEDGE_ARTIFACT_RELATIVE_PATH = PATTERN_KNOWLEDGE_RELATIVE_PATH;
