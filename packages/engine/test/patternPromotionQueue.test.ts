import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildDoctrineCandidatesArtifact,
  buildPatternReviewQueue,
  findCanonicalPatternKnowledge,
  lookupPromotedMemoryKnowledge,
  PATTERN_CONVERGENCE_RELATIVE_PATH,
  PATTERN_KNOWLEDGE_ARTIFACT_RELATIVE_PATH,
  PATTERN_REVIEW_DECISIONS_RELATIVE_PATH,
  PATTERN_REVIEW_QUEUE_RELATIVE_PATH,
  readPatternReviewDecisions,
  queryPatternReviewQueue,
  queryPromotedPatterns,
  promotePatternCandidate,
  retirePromotedKnowledge,
  supersedePromotedKnowledge,
  buildPatternConvergenceArtifact,
  writePatternReviewQueue
} from '../src/index.js';
import { readRuntimeMemoryEnvelope } from '../src/intelligence/runtimeMemory.js';
import type { PatternCompactionArtifact } from '../src/compaction/compactPatterns.js';
import type { ConvergencePrioritySuggestion } from '../src/compaction/promotionQueue.js';

const createRepo = (name: string): string => fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));

const compactedPattern = (occurrences: number): PatternCompactionArtifact => ({
  schemaVersion: '1.0',
  command: 'pattern-compaction',
  patterns: [{ id: 'MODULE_TEST_ABSENCE', bucket: 'testing', occurrences, examples: ['module lacks tests'] }]
});

describe('pattern promotion queue', () => {
  it('builds deterministic review queue from compacted patterns', () => {
    const artifact: PatternCompactionArtifact = {
      schemaVersion: '1.0',
      command: 'pattern-compaction',
      patterns: [
        { id: 'MODULE_TEST_ABSENCE', bucket: 'testing', occurrences: 3, examples: ['module lacks tests'] },
        { id: 'SINGLE_OBSERVATION', bucket: 'documentation', occurrences: 1, examples: ['single signal'] }
      ]
    };

    const queue = buildPatternReviewQueue(artifact, '2026-01-01T00:00:00.000Z');
    expect(queue.candidates).toHaveLength(1);
    expect(queue.candidates[0]).toMatchObject({ id: 'candidate-module_test_absence', sourcePatternId: 'MODULE_TEST_ABSENCE' });
    expect(queue.candidates[0]?.convergencePrioritySuggestion.proposalOnly).toBe(true);
    expect(queue.candidates[0]?.convergencePrioritySuggestion.suggestedPriority).toBeDefined();
  });

  it('promotes approved candidates and removes them from queue', () => {
    const repo = createRepo('playbook-pattern-promotion');
    const queue = {
      schemaVersion: '1.0' as const,
      kind: 'playbook-pattern-review-queue' as const,
      generatedAt: '2026-01-01T00:00:00.000Z',
      candidates: [
        {
          id: 'candidate-module_test_absence',
          sourcePatternId: 'MODULE_TEST_ABSENCE',
          canonicalPatternName: 'module test absence',
          whyItExists: 'because',
          examples: ['module lacks tests'],
          confidence: 0.9,
          reusableEngineeringMeaning: 'meaning',
          recurrenceCount: 3,
          repoSurfaceBreadth: 0.6,
          remediationUsefulness: 0.8,
          canonicalClarity: 0.9,
          falsePositiveRisk: 0.1,
          promotionScore: 0.83,
          attractorScoreBreakdown: {
            recurrence_score: 0.6,
            cross_domain_score: 1,
            evidence_score: 0.5,
            reuse_score: 0.7,
            governance_score: 0.9,
            attractor_score: 0.7,
            explanation: 'Attractor score ranks representational persistence and utility. It does not claim ontology or truth.'
          },
          convergencePrioritySuggestion: {
            proposalOnly: true,
            suggestedPriority: 'medium',
            weightedScore: 0.804,
            weightingFactors: {
              basePromotionScore: 0.83,
              convergenceConfidence: 0.7,
              convergenceMemberCount: 2,
              clusterMatch: true
            },
            rationale: 'Proposal-only weighting signal.',
            matchedClusterId: 'cluster:module-test-review'
          } as unknown as ConvergencePrioritySuggestion,
          stage: 'review' as const
        }
      ]
    };
    writePatternReviewQueue(repo, queue);

    const decision = promotePatternCandidate(repo, { id: 'candidate-module_test_absence', decision: 'approve', decidedAt: '2026-01-02T00:00:00.000Z' });
    expect(decision.decision.decision).toBe('approve');

    const queued = queryPatternReviewQueue(repo);
    expect(queued.candidates).toHaveLength(0);

    const promoted = queryPromotedPatterns(repo);
    expect(promoted.promotedPatterns).toHaveLength(1);
    expect(promoted.promotedPatterns[0].id).toBe('MODULE_TEST_ABSENCE');
  });

  it('records rejections durably, keeps them out of the rebuilt queue, and re-queues on changed evidence', () => {
    const repo = createRepo('playbook-pattern-reject');
    const compacted = (occurrences: number): PatternCompactionArtifact => ({
      schemaVersion: '1.0',
      command: 'pattern-compaction',
      patterns: [{ id: 'MODULE_TEST_ABSENCE', bucket: 'testing', occurrences, examples: ['module lacks tests'] }]
    });

    const queue = buildPatternReviewQueue(compacted(3), '2026-01-01T00:00:00.000Z', { repoRoot: repo });
    expect(queue.candidates).toHaveLength(1);
    writePatternReviewQueue(repo, queue);

    const record = promotePatternCandidate(repo, {
      id: 'candidate-module_test_absence',
      decision: 'reject',
      rationale: 'Too noisy.',
      decidedAt: '2026-01-02T00:00:00.000Z'
    });
    expect(record.decision.decision).toBe('reject');
    expect(queryPatternReviewQueue(repo).candidates).toHaveLength(0);
    expect(queryPromotedPatterns(repo).promotedPatterns).toHaveLength(0);

    const log = JSON.parse(fs.readFileSync(path.join(repo, PATTERN_REVIEW_DECISIONS_RELATIVE_PATH), 'utf8'));
    expect(log).toMatchObject({ schemaVersion: '1.0', kind: 'playbook-pattern-review-decisions' });
    expect(log.decisions).toHaveLength(1);
    expect(log.decisions[0]).toMatchObject({
      candidateId: 'candidate-module_test_absence',
      sourcePatternId: 'MODULE_TEST_ABSENCE',
      decision: { decision: 'reject', decidedBy: 'human-reviewed-local', decidedAt: '2026-01-02T00:00:00.000Z', rationale: 'Too noisy.' }
    });
    expect(log.decisions[0].evidenceFingerprint).toMatch(/^[0-9a-f]{64}$/);

    // Same evidence: rejected candidate stays out of a rebuilt queue.
    expect(buildPatternReviewQueue(compacted(3), '2026-01-03T00:00:00.000Z', { repoRoot: repo }).candidates).toHaveLength(0);
    // Changed evidence (higher recurrence): candidate returns for review.
    expect(buildPatternReviewQueue(compacted(4), '2026-01-03T00:00:00.000Z', { repoRoot: repo }).candidates).toHaveLength(1);
  });

  it('appends every decision in recorded order and stops suppressing after a later approval', () => {
    const repo = createRepo('playbook-pattern-decision-log');
    const compacted: PatternCompactionArtifact = {
      schemaVersion: '1.0',
      command: 'pattern-compaction',
      patterns: [{ id: 'MODULE_TEST_ABSENCE', bucket: 'testing', occurrences: 3, examples: ['module lacks tests'] }]
    };

    for (const [decision, decidedAt] of [
      ['reject', '2026-01-02T00:00:00.000Z'],
      ['approve', '2026-01-03T00:00:00.000Z']
    ] as const) {
      writePatternReviewQueue(repo, {
        schemaVersion: '1.0',
        kind: 'playbook-pattern-review-queue',
        generatedAt: '2026-01-01T00:00:00.000Z',
        candidates: buildPatternReviewQueue(compacted, '2026-01-01T00:00:00.000Z').candidates
      });
      promotePatternCandidate(repo, { id: 'candidate-module_test_absence', decision, decidedAt });
    }

    const decisions = readPatternReviewDecisions(repo).decisions;
    expect(decisions.map((entry) => entry.decision.decision)).toEqual(['reject', 'approve']);
    expect(decisions.map((entry) => entry.decision.decidedAt)).toEqual(['2026-01-02T00:00:00.000Z', '2026-01-03T00:00:00.000Z']);
    expect(buildPatternReviewQueue(compacted, '2026-01-04T00:00:00.000Z', { repoRoot: repo }).candidates).toHaveLength(1);
  });

  it('lands an approved pattern in the canonical knowledge store with provenance pointing at the review-queue item', () => {
    const repo = createRepo('playbook-pattern-canonical-approve');
    writePatternReviewQueue(repo, buildPatternReviewQueue(compactedPattern(3), '2026-01-01T00:00:00.000Z'));

    promotePatternCandidate(repo, { id: 'candidate-module_test_absence', decision: 'approve', decidedAt: '2026-01-02T00:00:00.000Z' });

    const knowledge = lookupPromotedMemoryKnowledge(repo, { kind: 'pattern' });
    expect(knowledge).toHaveLength(1);
    const evidenceFingerprint = readPatternReviewDecisions(repo).decisions[0]?.evidenceFingerprint;
    expect(knowledge[0]).toMatchObject({
      kind: 'pattern',
      title: 'module test absence',
      ruleId: 'MODULE_TEST_ABSENCE',
      module: 'pattern-review',
      failureShape: 'module test absence',
      status: 'active',
      candidateId: `pattern-review:candidate-module_test_absence:${evidenceFingerprint?.slice(0, 12)}`,
      provenance: [
        {
          eventId: 'candidate-module_test_absence',
          sourcePath: PATTERN_REVIEW_QUEUE_RELATIVE_PATH,
          fingerprint: evidenceFingerprint,
          runId: null
        }
      ]
    });
    expect(knowledge[0]?.summary).toContain('module lacks tests');
    expect(findCanonicalPatternKnowledge(repo, 'candidate-module_test_absence')).toEqual({
      artifactPath: PATTERN_KNOWLEDGE_ARTIFACT_RELATIVE_PATH,
      knowledgeId: knowledge[0]?.knowledgeId
    });
    expect(fs.existsSync(path.join(repo, '.playbook', 'memory', 'candidates.json'))).toBe(false);
  });

  it('restores an existing memory candidates artifact byte-for-byte after landing the pattern', () => {
    const repo = createRepo('playbook-pattern-canonical-restore');
    const candidatesPath = path.join(repo, '.playbook', 'memory', 'candidates.json');
    fs.mkdirSync(path.dirname(candidatesPath), { recursive: true });
    const original = '{\n  "schemaVersion": "1.0",\n  "command": "memory-replay",\n  "candidates": []\n}\n';
    fs.writeFileSync(candidatesPath, original);
    writePatternReviewQueue(repo, buildPatternReviewQueue(compactedPattern(3), '2026-01-01T00:00:00.000Z'));

    promotePatternCandidate(repo, { id: 'candidate-module_test_absence', decision: 'approve', decidedAt: '2026-01-02T00:00:00.000Z' });

    expect(fs.readFileSync(candidatesPath, 'utf8')).toBe(original);
    expect(lookupPromotedMemoryKnowledge(repo, { kind: 'pattern' })).toHaveLength(1);
  });

  it('writes nothing to the canonical knowledge store for a rejected decision', () => {
    const repo = createRepo('playbook-pattern-canonical-reject');
    writePatternReviewQueue(repo, buildPatternReviewQueue(compactedPattern(3), '2026-01-01T00:00:00.000Z'));

    promotePatternCandidate(repo, { id: 'candidate-module_test_absence', decision: 'reject', decidedAt: '2026-01-02T00:00:00.000Z' });

    expect(fs.existsSync(path.join(repo, PATTERN_KNOWLEDGE_ARTIFACT_RELATIVE_PATH))).toBe(false);
    expect(findCanonicalPatternKnowledge(repo, 'candidate-module_test_absence')).toBeNull();
  });

  it('keeps one canonical entry when the same approval is rerun after the queue is rebuilt', () => {
    const repo = createRepo('playbook-pattern-canonical-rerun-rebuilt');
    for (const decidedAt of ['2026-01-02T00:00:00.000Z', '2026-01-03T00:00:00.000Z']) {
      writePatternReviewQueue(repo, buildPatternReviewQueue(compactedPattern(3), '2026-01-01T00:00:00.000Z', { repoRoot: repo }));
      promotePatternCandidate(repo, { id: 'candidate-module_test_absence', decision: 'approve', decidedAt });
    }

    expect(lookupPromotedMemoryKnowledge(repo, { kind: 'pattern', includeSuperseded: true })).toHaveLength(1);
    expect(queryPromotedPatterns(repo).promotedPatterns).toHaveLength(1);
  });

  it('treats a rerun approval of an already-promoted id as a no-op instead of an unknown-id error', () => {
    const repo = createRepo('playbook-pattern-canonical-rerun-direct');
    writePatternReviewQueue(repo, buildPatternReviewQueue(compactedPattern(3), '2026-01-01T00:00:00.000Z'));
    const first = promotePatternCandidate(repo, { id: 'candidate-module_test_absence', decision: 'approve', decidedAt: '2026-01-02T00:00:00.000Z' });

    const rerun = promotePatternCandidate(repo, { id: 'candidate-module_test_absence', decision: 'approve', decidedAt: '2026-01-05T00:00:00.000Z' });

    expect(rerun).toEqual(first);
    expect(readPatternReviewDecisions(repo).decisions).toHaveLength(1);
    expect(lookupPromotedMemoryKnowledge(repo, { kind: 'pattern', includeSuperseded: true })).toHaveLength(1);
    expect(() => promotePatternCandidate(repo, { id: 'candidate-module_test_absence', decision: 'reject' })).toThrow(
      'playbook patterns promote: unknown candidate id "candidate-module_test_absence".'
    );
  });

  it('supersedes the earlier canonical entry when the pattern is re-approved on changed evidence', () => {
    const repo = createRepo('playbook-pattern-canonical-changed-evidence');
    for (const [occurrences, decidedAt] of [
      [3, '2026-01-02T00:00:00.000Z'],
      [4, '2026-01-03T00:00:00.000Z']
    ] as const) {
      writePatternReviewQueue(repo, buildPatternReviewQueue(compactedPattern(occurrences), '2026-01-01T00:00:00.000Z', { repoRoot: repo }));
      promotePatternCandidate(repo, { id: 'candidate-module_test_absence', decision: 'approve', decidedAt });
    }

    const all = lookupPromotedMemoryKnowledge(repo, { kind: 'pattern', includeSuperseded: true });
    expect(all).toHaveLength(2);
    expect(all.map((entry) => entry.status).sort()).toEqual(['active', 'superseded']);
    const active = lookupPromotedMemoryKnowledge(repo, { kind: 'pattern' });
    expect(active).toHaveLength(1);
    expect(findCanonicalPatternKnowledge(repo, 'candidate-module_test_absence')?.knowledgeId).toBe(active[0]?.knowledgeId);
  });

  it('fails before writing any receipt when the memory candidates artifact is unreadable', () => {
    const repo = createRepo('playbook-pattern-canonical-corrupt');
    const candidatesPath = path.join(repo, '.playbook', 'memory', 'candidates.json');
    fs.mkdirSync(path.dirname(candidatesPath), { recursive: true });
    fs.writeFileSync(candidatesPath, '{ not json');
    writePatternReviewQueue(repo, buildPatternReviewQueue(compactedPattern(3), '2026-01-01T00:00:00.000Z'));

    expect(() => promotePatternCandidate(repo, { id: 'candidate-module_test_absence', decision: 'approve' })).toThrow();

    expect(fs.readFileSync(candidatesPath, 'utf8')).toBe('{ not json');
    expect(readPatternReviewDecisions(repo).decisions).toEqual([]);
    expect(queryPatternReviewQueue(repo).candidates).toHaveLength(1);
    expect(queryPromotedPatterns(repo).promotedPatterns).toHaveLength(0);
  });

  it('returns an empty decision log when none has been recorded', () => {
    expect(readPatternReviewDecisions(createRepo('playbook-pattern-no-decisions')).decisions).toEqual([]);
  });

  it('builds doctrine candidates artifact from strong review candidates only', () => {
    const queue = {
      schemaVersion: '1.0' as const,
      kind: 'playbook-pattern-review-queue' as const,
      generatedAt: '2026-01-01T00:00:00.000Z',
      candidates: [
        {
          id: 'candidate-strong-pattern',
          sourcePatternId: 'STRONG_PATTERN',
          canonicalPatternName: 'strong pattern',
          whyItExists: 'because',
          examples: ['ref-1', 'ref-2', 'ref-3'],
          confidence: 0.9,
          reusableEngineeringMeaning: 'strong guidance',
          recurrenceCount: 3,
          repoSurfaceBreadth: 0.6,
          remediationUsefulness: 0.8,
          canonicalClarity: 0.9,
          falsePositiveRisk: 0.1,
          promotionScore: 0.86,
          attractorScoreBreakdown: {
            recurrence_score: 0.6,
            cross_domain_score: 1,
            evidence_score: 0.8,
            reuse_score: 0.8,
            governance_score: 0.9,
            attractor_score: 0.86,
            explanation: 'Strong signal.'
          },
          convergencePrioritySuggestion: {
            proposalOnly: true,
            suggestedPriority: 'high',
            weightedScore: 0.88,
            weightingFactors: {
              basePromotionScore: 0.86,
              convergenceConfidence: 0.95,
              convergenceMemberCount: 3,
              clusterMatch: true
            },
            rationale: 'Proposal-only weighting signal.',
            matchedClusterId: 'cluster:strong-pattern'
          } as unknown as ConvergencePrioritySuggestion,
          stage: 'review' as const
        },
        {
          id: 'candidate-weak-pattern',
          sourcePatternId: 'WEAK_PATTERN',
          canonicalPatternName: 'weak pattern',
          whyItExists: 'because',
          examples: ['ref-1', 'ref-2'],
          confidence: 0.59,
          reusableEngineeringMeaning: 'weak guidance',
          recurrenceCount: 2,
          repoSurfaceBreadth: 0.5,
          remediationUsefulness: 0.6,
          canonicalClarity: 0.8,
          falsePositiveRisk: 0.2,
          promotionScore: 0.62,
          attractorScoreBreakdown: {
            recurrence_score: 0.4,
            cross_domain_score: 0.8,
            evidence_score: 0.5,
            reuse_score: 0.5,
            governance_score: 0.7,
            attractor_score: 0.8,
            explanation: 'Not strong enough.'
          },
          convergencePrioritySuggestion: {
            proposalOnly: true,
            suggestedPriority: 'low',
            weightedScore: 0.58,
            weightingFactors: {
              basePromotionScore: 0.62,
              convergenceConfidence: 0.4,
              convergenceMemberCount: 1,
              clusterMatch: false
            },
            rationale: 'Proposal-only weighting signal.',
            matchedClusterId: null
          } as unknown as ConvergencePrioritySuggestion,
          stage: 'review' as const
        }
      ]
    };

    const doctrine = buildDoctrineCandidatesArtifact(queue);
    expect(doctrine.kind).toBe('playbook-doctrine-candidates');
    expect(doctrine.reviewOnly).toBe(true);
    expect(doctrine.candidates).toHaveLength(1);
    expect(doctrine.candidates[0]).toMatchObject({
      candidateId: 'candidate-strong-pattern',
      sourcePatternId: 'STRONG_PATTERN',
      metrics: {
        strength: 0.86,
        evidence_refs: 3,
        instances: 3,
        outcome_confidence: 0.9
      },
      reviewState: 'review_required'
    });
  });

  it('reads convergence clusters and emits additive proposal-only priority suggestions', () => {
    const repo = createRepo('playbook-pattern-convergence-weighting');
    const convergencePath = path.join(repo, PATTERN_CONVERGENCE_RELATIVE_PATH);
    fs.mkdirSync(path.dirname(convergencePath), { recursive: true });
    fs.writeFileSync(
      convergencePath,
      JSON.stringify(
        {
          schemaVersion: '1.0',
          kind: 'pattern-convergence',
          generatedAt: '2026-01-01T00:00:00.000Z',
          proposalOnly: true,
          sourceArtifacts: ['.playbook/pattern-candidates.json'],
          clusters: [
            {
              clusterId: 'cluster:module-test-governance',
              intent: 'testing-governance',
              constraint_class: 'mutation-boundary',
              resolution_strategy: 'review-gated-promotion',
              members: [{ source: 'candidate', id: 'candidate-one', title: 'module test governance', intent: 'testing-governance', constraint_class: 'mutation-boundary', resolution_strategy: 'review-gated-promotion' }],
              shared_abstraction: 'shared',
              convergence_confidence: 0.9,
              recommended_higher_order_pattern: 'recommendation'
            }
          ]
        },
        null,
        2
      )
    );

    const artifact: PatternCompactionArtifact = {
      schemaVersion: '1.0',
      command: 'pattern-compaction',
      patterns: [{ id: 'MODULE_TEST_GOVERNANCE', bucket: 'testing', occurrences: 3, examples: ['module test governance'] }]
    };

    const queue = buildPatternReviewQueue(artifact, '2026-01-01T00:00:00.000Z', { repoRoot: repo });
    expect(queue.candidates[0]?.convergencePrioritySuggestion).toMatchObject({
      proposalOnly: true,
      matchedClusterId: 'cluster:module-test-governance'
    });
  });
});

// A v0.79.0 approval wrote both stores; the legacy copy must never resurrect an entry a human retired or superseded.
describe('legacy patterns-promoted.json fallback after retire / supersede', () => {
  const twoPatterns = (): PatternCompactionArtifact => ({
    schemaVersion: '1.0',
    command: 'pattern-compaction',
    patterns: [
      { id: 'MODULE_TEST_ABSENCE', bucket: 'testing', occurrences: 3, examples: ['module lacks tests'] },
      { id: 'DOCS_DRIFT', bucket: 'documentation', occurrences: 3, examples: ['docs drift from code'] }
    ]
  });

  const approveBothAndWriteLegacyCopy = (name: string): string => {
    const repo = createRepo(name);
    writePatternReviewQueue(repo, buildPatternReviewQueue(twoPatterns(), '2026-01-01T00:00:00.000Z'));
    promotePatternCandidate(repo, { id: 'candidate-module_test_absence', decision: 'approve', decidedAt: '2026-01-02T00:00:00.000Z' });
    promotePatternCandidate(repo, { id: 'candidate-docs_drift', decision: 'approve', decidedAt: '2026-01-02T00:00:00.000Z' });
    const legacyEntries = queryPromotedPatterns(repo).promotedPatterns;
    expect(legacyEntries.map((entry) => entry.id)).toEqual(['DOCS_DRIFT', 'MODULE_TEST_ABSENCE']);
    fs.writeFileSync(
      path.join(repo, '.playbook', 'patterns-promoted.json'),
      JSON.stringify({ schemaVersion: '1.0', kind: 'playbook-promoted-patterns', promotedPatterns: legacyEntries }, null, 2)
    );
    return repo;
  };

  const knowledgeIdFor = (repo: string, ruleId: string): string => {
    const entry = lookupPromotedMemoryKnowledge(repo, { kind: 'pattern' }).find((item) => item.ruleId === ruleId);
    expect(entry).toBeDefined();
    return entry!.knowledgeId;
  };

  const expectAbsentEverywhere = (repo: string, ruleId: string): void => {
    const view = queryPromotedPatterns(repo);
    expect(view.promotedPatterns.map((entry) => entry.id)).not.toContain(ruleId);
    expect(view.deprecation).toBeUndefined();

    const convergence = buildPatternConvergenceArtifact(repo);
    const promotedMembers = convergence.clusters.flatMap((cluster) => cluster.members).filter((member) => member.source === 'promoted');
    expect(promotedMembers.map((member) => member.id)).not.toContain(ruleId);
    expect(convergence.sourceArtifacts).not.toContain('.playbook/patterns-promoted.json');

    const envelope = readRuntimeMemoryEnvelope(repo, { limit: 10 });
    expect(envelope.knowledgeHits.filter((hit) => hit.source === 'promoted-pattern').map((hit) => hit.id)).not.toContain(ruleId);
    expect(envelope.memorySources.find((source) => source.kind === 'promoted-patterns')).toMatchObject({ records: 0, available: false });
  };

  it('keeps a retired canonical entry out of the view, convergence and ask --with-memory sources', () => {
    const repo = approveBothAndWriteLegacyCopy('playbook-pattern-legacy-retired');
    retirePromotedKnowledge(repo, knowledgeIdFor(repo, 'MODULE_TEST_ABSENCE'), { reason: 'No longer true.' });

    expectAbsentEverywhere(repo, 'MODULE_TEST_ABSENCE');
    expect(queryPromotedPatterns(repo).promotedPatterns.map((entry) => entry.id)).toEqual(['DOCS_DRIFT']);
  });

  it('keeps a superseded canonical entry out of the view, convergence and ask --with-memory sources', () => {
    const repo = approveBothAndWriteLegacyCopy('playbook-pattern-legacy-superseded');
    supersedePromotedKnowledge(repo, knowledgeIdFor(repo, 'MODULE_TEST_ABSENCE'), knowledgeIdFor(repo, 'DOCS_DRIFT'));

    expectAbsentEverywhere(repo, 'MODULE_TEST_ABSENCE');
    expect(queryPromotedPatterns(repo).promotedPatterns.map((entry) => entry.id)).toEqual(['DOCS_DRIFT']);
  });

  it('still reads a legacy-only entry (no canonical entry in any status) as a fallback', () => {
    const repo = approveBothAndWriteLegacyCopy('playbook-pattern-legacy-only');
    fs.rmSync(path.join(repo, '.playbook', 'memory'), { recursive: true, force: true });

    const view = queryPromotedPatterns(repo);
    expect(view.promotedPatterns.map((entry) => entry.id)).toEqual(['DOCS_DRIFT', 'MODULE_TEST_ABSENCE']);
    expect(view.deprecation).toContain('.playbook/patterns-promoted.json');
  });
});

describe('rerun approval when the canonical entry is gone', () => {
  it('fails with a message naming the candidate and the store path when no canonical entry and no legacy file exist', () => {
    const repo = createRepo('playbook-pattern-replay-missing');
    writePatternReviewQueue(repo, buildPatternReviewQueue(compactedPattern(3), '2026-01-01T00:00:00.000Z'));
    promotePatternCandidate(repo, { id: 'candidate-module_test_absence', decision: 'approve', decidedAt: '2026-01-02T00:00:00.000Z' });
    fs.rmSync(path.join(repo, '.playbook', 'memory'), { recursive: true, force: true });

    let message = '';
    try {
      promotePatternCandidate(repo, { id: 'candidate-module_test_absence', decision: 'approve' });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('candidate-module_test_absence');
    expect(message).toContain(PATTERN_KNOWLEDGE_ARTIFACT_RELATIVE_PATH);
    expect(message).toContain(PATTERN_REVIEW_DECISIONS_RELATIVE_PATH);
    expect(message).not.toContain('unknown candidate id');
    expect(readPatternReviewDecisions(repo).decisions).toHaveLength(1);
  });

  it('fails with a message saying the entry was retired instead of re-landing it', () => {
    const repo = createRepo('playbook-pattern-replay-retired');
    writePatternReviewQueue(repo, buildPatternReviewQueue(compactedPattern(3), '2026-01-01T00:00:00.000Z'));
    promotePatternCandidate(repo, { id: 'candidate-module_test_absence', decision: 'approve', decidedAt: '2026-01-02T00:00:00.000Z' });
    const [entry] = lookupPromotedMemoryKnowledge(repo, { kind: 'pattern' });
    retirePromotedKnowledge(repo, entry!.knowledgeId, { reason: 'Stale.' });

    expect(() => promotePatternCandidate(repo, { id: 'candidate-module_test_absence', decision: 'approve' })).toThrow(
      new RegExp(`${entry!.knowledgeId}.*retired`)
    );
    expect(lookupPromotedMemoryKnowledge(repo, { kind: 'pattern', includeSuperseded: true }).map((item) => item.status)).toEqual(['retired']);
  });
});
