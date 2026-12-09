import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { expandRuntimeTaskMemoryProvenance, readRuntimeMemoryEnvelope } from '../src/intelligence/runtimeMemory.js';

const writeJson = (filePath: string, payload: unknown): void => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
};

const setupRuntimeMemoryBridgeRepo = (): string => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-runtime-memory-bridge-'));

  writeJson(path.join(root, '.playbook/runs/run-1.json'), {
    id: 'run-1',
    version: 1,
    intent: { id: 'intent-1', goal: 'goal', scope: [], constraints: [], requested_by: 'user' },
    steps: [
      {
        id: 'step-1',
        kind: 'apply',
        status: 'passed',
        inputs: {
          taskId: 'task-1',
          dryRun: true,
          planTaskId: 'plan-task-1',
          policyDecision: { policyState: 'allow' },
          task: { advisory: { outcomeLearning: { influencedByKnowledgeIds: ['cand-1'] } } }
        },
        outputs: {
          dryRun: true,
          runtimeTaskId: 'runtime-task-1',
          knowledgeIds: ['knowledge-1']
        },
        evidence: [{ id: 'ev-1', kind: 'artifact', ref: '.playbook/plan.json' }]
      }
    ],
    checkpoints: [],
    created_at: '2026-02-01T00:00:00.000Z',
    frozen: false
  });

  writeJson(path.join(root, '.playbook/memory/events/event-1.json'), {
    schemaVersion: '1.0',
    kind: 'apply_run',
    eventInstanceId: 'event-1',
    eventFingerprint: 'fp-1',
    createdAt: '2026-02-01T00:01:00.000Z',
    repoRevision: 'abc123',
    sources: [],
    subjectModules: ['engine'],
    ruleIds: ['PB001'],
    riskSummary: { level: 'low', signals: [] },
    outcome: { status: 'success', summary: 'apply succeeded' },
    salienceInputs: {},
    evidence: [
      {
        kind: 'session-evidence-reference',
        schemaVersion: '1.0.0',
        sessionId: 'repo-local',
        stepId: 'apply-summary',
        artifactPath: '.playbook/plan.json',
        capturedAt: 1
      }
    ]
  });

  writeJson(path.join(root, '.playbook/memory/candidates.json'), {
    schemaVersion: '1.0',
    command: 'memory-replay',
    sourceIndex: '.playbook/memory/index.json',
    generatedAt: '2026-02-02T00:00:00.000Z',
    totalEvents: 1,
    clustersEvaluated: 1,
    candidates: [
      {
        candidateId: 'cand-1',
        kind: 'pattern',
        title: 'candidate',
        summary: 'candidate summary',
        clusterKey: 'k1',
        salienceScore: 0.5,
        salienceFactors: {
          severity: 1,
          recurrenceCount: 1,
          blastRadius: 1,
          crossModuleSpread: 1,
          ownershipDocsGap: 0,
          novelSuccessfulRemediationSignal: 0
        },
        fingerprint: 'fp-1',
        module: 'engine',
        ruleId: 'PB001',
        failureShape: 'shape',
        eventCount: 1,
        provenance: [
          { eventId: 'event-1', sourcePath: 'events/event-1.json', fingerprint: 'fp-1', runId: 'run-1' }
        ],
        lastSeenAt: '2026-02-02T00:00:00.000Z',
        supersession: { evolutionOrdinal: 1, priorCandidateIds: [], supersedesCandidateIds: [] }
      }
    ]
  });

  writeJson(path.join(root, '.playbook/memory/knowledge/patterns.json'), {
    schemaVersion: '1.0',
    artifact: 'memory-knowledge',
    kind: 'pattern',
    generatedAt: '2026-02-02T00:00:00.000Z',
    entries: [
      {
        knowledgeId: 'knowledge-1',
        candidateId: 'cand-1',
        sourceCandidateIds: ['cand-1'],
        sourceEventFingerprints: ['fp-1'],
        kind: 'pattern',
        title: 'promoted',
        summary: 'promoted summary',
        fingerprint: 'fp-1',
        module: 'engine',
        ruleId: 'PB001',
        failureShape: 'shape',
        promotedAt: '2026-02-03T00:00:00.000Z',
        provenance: [{ eventId: 'event-1', sourcePath: 'events/event-1.json', fingerprint: 'fp-1', runId: 'run-1' }],
        status: 'active',
        supersedes: [],
        supersededBy: []
      }
    ]
  });

  return root;
};

describe('runtime memory bridge', () => {
  it('links runtime run/task records to memory provenance and knowledge references', () => {
    const root = setupRuntimeMemoryBridgeRepo();

    const envelope = readRuntimeMemoryEnvelope(root, { limit: 5 });

    expect(envelope.memorySources.some((source) => source.kind === 'runtime-runs' && source.records === 1)).toBe(true);
    expect(envelope.runtimeTaskProvenance).toEqual([
      expect.objectContaining({
        runId: 'run-1',
        taskId: 'task-1',
        memoryEventId: 'event-1',
        memoryFingerprint: 'fp-1',
        knowledgeIds: ['cand-1', 'knowledge-1'],
        eventKind: 'apply_run'
      })
    ]);
    expect(envelope.dryRunEvidence).toEqual([
      expect.objectContaining({
        runId: 'run-1',
        stepId: 'step-1',
        taskId: 'task-1',
        sourcePlanTaskId: 'plan-task-1',
        runtimeTaskId: 'runtime-task-1',
        policyDecision: 'allow',
        knowledgeIds: ['cand-1', 'knowledge-1'],
        evidenceRefs: ['.playbook/plan.json']
      })
    ]);
  });

  it('keeps doctrine layer empty without a registry and does not leak candidate records when present', () => {
    const root = setupRuntimeMemoryBridgeRepo();
    expect(readRuntimeMemoryEnvelope(root, { limit: 5 }).doctrineHits).toEqual([]);

    writeJson(path.join(root, 'docs/doctrine/atlas-engineering-doctrine-registry.v1.json'), {
      schema_version: 'atlas-engineering-doctrine-registry.v1',
      records: [
        { id: 'rule-b', kind: 'rule', lifecycle: 'promoted', statement: 'B statement', scope: { truth_class: 'universal-doctrine', applies_to: 'x' }, evidence: [] },
        { id: 'rule-a', kind: 'rule', lifecycle: 'promoted', statement: 'A statement', scope: { truth_class: 'universal-doctrine', applies_to: 'x' }, evidence: [] },
        { id: 'rule-c', kind: 'rule', lifecycle: 'candidate', statement: 'C statement', scope: { truth_class: 'universal-doctrine', applies_to: 'x' }, evidence: [] }
      ]
    });
    const envelope = readRuntimeMemoryEnvelope(root, { limit: 5 });
    expect(envelope.doctrineHits.map((hit) => hit.id)).toEqual(['rule-a', 'rule-b']);
  });

  it('expands task provenance through memory helpers', () => {
    const root = setupRuntimeMemoryBridgeRepo();

    const expanded = expandRuntimeTaskMemoryProvenance(root, [
      {
        runId: 'run-1',
        taskId: 'task-1',
        stepId: 'step-1',
        status: 'passed',
        memoryEventId: 'event-1',
        memoryFingerprint: 'fp-1',
        memorySourcePath: '.playbook/memory/events/event-1.json',
        knowledgeIds: []
      }
    ]);

    expect(expanded[0]).toMatchObject({
      eventKind: 'apply_run',
      eventSummary: 'apply succeeded',
      eventCreatedAt: '2026-02-01T00:01:00.000Z'
    });
  });

  it('does not emit duplicate bridge records on repeated reads', () => {
    const root = setupRuntimeMemoryBridgeRepo();

    const first = readRuntimeMemoryEnvelope(root, { limit: 5 });
    const second = readRuntimeMemoryEnvelope(root, { limit: 5 });

    expect(first.runtimeTaskProvenance).toEqual(second.runtimeTaskProvenance);
    expect(second.runtimeTaskProvenance).toHaveLength(1);
    expect(first.dryRunEvidence).toEqual(second.dryRunEvidence);
    expect(second.dryRunEvidence).toHaveLength(1);
  });

  it('reads knowledge hits from the canonical promoted store and the memory candidate queue, without repeating promoted candidates', () => {
    const root = setupRuntimeMemoryBridgeRepo();
    // Same staleness rule as `playbook memory candidates`: keep the fixture candidates fresh.
    const candidatesPath = path.join(root, '.playbook/memory/candidates.json');
    const queue = JSON.parse(fs.readFileSync(candidatesPath, 'utf8'));
    queue.candidates[0].lastSeenAt = new Date().toISOString();
    // cand-1 was promoted as knowledge-1 (sourceCandidateIds); cand-2 is still open for review.
    queue.candidates.push({ ...queue.candidates[0], candidateId: 'cand-2', summary: 'open candidate summary', salienceScore: 0.4 });
    writeJson(candidatesPath, queue);

    const envelope = readRuntimeMemoryEnvelope(root, { limit: 5 });

    expect(envelope.knowledgeHits).toEqual([
      { id: 'knowledge-1', source: 'promoted-knowledge', summary: 'promoted summary' },
      { id: 'cand-2', source: 'memory-candidate', summary: 'open candidate summary', confidence: 0.4 }
    ]);
    expect(envelope.memorySources.find((source) => source.kind === 'promoted-knowledge')).toEqual({
      kind: 'promoted-knowledge',
      artifact: '.playbook/memory/knowledge',
      available: true,
      records: 1
    });
    expect(envelope.memorySources.find((source) => source.kind === 'memory-candidates')).toEqual({
      kind: 'memory-candidates',
      artifact: '.playbook/memory/candidates.json',
      available: true,
      records: 1
    });
    // Legacy stores are not listed when they are absent.
    expect(envelope.memorySources.some((source) => source.kind === 'promoted-patterns' || source.kind === 'knowledge-candidates')).toBe(false);
  });

  it('skips retired and superseded promoted entries', () => {
    const root = setupRuntimeMemoryBridgeRepo();
    const knowledgePath = path.join(root, '.playbook/memory/knowledge/patterns.json');
    const artifact = JSON.parse(fs.readFileSync(knowledgePath, 'utf8'));
    artifact.entries[0].status = 'retired';
    writeJson(knowledgePath, artifact);

    const envelope = readRuntimeMemoryEnvelope(root, { limit: 5 });
    expect(envelope.knowledgeHits.some((hit) => hit.source === 'promoted-knowledge')).toBe(false);
    expect(envelope.memorySources.find((source) => source.kind === 'promoted-knowledge')).toMatchObject({ available: false, records: 0 });
  });

  it('reads legacy stores only as a fallback and marks them with a one-line deprecation note', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-runtime-memory-legacy-'));
    writeJson(path.join(root, '.playbook/patterns-promoted.json'), {
      schemaVersion: '1.0',
      kind: 'playbook-promoted-patterns',
      promotedPatterns: [{
        id: 'LEGACY_PATTERN',
        sourceCandidateId: 'candidate-legacy_pattern',
        canonicalPatternName: 'legacy pattern',
        whyItExists: 'legacy why',
        examples: [],
        confidence: 0.8,
        reusableEngineeringMeaning: 'legacy meaning',
        promotedAt: '2026-01-01T00:00:00.000Z',
        reviewRecord: {}
      }]
    });
    writeJson(path.join(root, '.playbook/knowledge/candidates.json'), {
      candidates: [{ candidateId: 'draft-1', theme: 'draft theme', evidence: [{ path: 'src/a.ts' }] }]
    });

    const envelope = readRuntimeMemoryEnvelope(root, { limit: 5 });

    expect(envelope.knowledgeHits.map((hit) => [hit.id, hit.source])).toEqual([
      ['LEGACY_PATTERN', 'promoted-pattern'],
      ['draft-1', 'knowledge-candidate']
    ]);
    const legacyPromoted = envelope.memorySources.find((source) => source.kind === 'promoted-patterns');
    const legacyDraft = envelope.memorySources.find((source) => source.kind === 'knowledge-candidates');
    expect(legacyPromoted).toMatchObject({ artifact: '.playbook/patterns-promoted.json', records: 1 });
    expect(legacyPromoted?.deprecation).toMatch(/^Deprecated: .*\.playbook\/memory\/knowledge/);
    expect(legacyPromoted?.deprecation).not.toContain('\n');
    expect(legacyDraft).toMatchObject({ artifact: '.playbook/knowledge/candidates.json', records: 1 });
    expect(legacyDraft?.deprecation).toMatch(/^Deprecated: .*memory replay/);

    // Once the canonical queue exists the learn draft is no longer read directly (replay folds it in).
    writeJson(path.join(root, '.playbook/memory/candidates.json'), { schemaVersion: '1.0', command: 'memory-replay', candidates: [] });
    const afterReplay = readRuntimeMemoryEnvelope(root, { limit: 5 });
    expect(afterReplay.knowledgeHits.some((hit) => hit.source === 'knowledge-candidate')).toBe(false);
  });

  it('does not throw on an unreadable learn draft', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-runtime-memory-bad-draft-'));
    fs.mkdirSync(path.join(root, '.playbook/knowledge'), { recursive: true });
    fs.writeFileSync(path.join(root, '.playbook/knowledge/candidates.json'), '{not json', 'utf8');
    expect(() => readRuntimeMemoryEnvelope(root, { limit: 5 })).not.toThrow();
  });

  it('keeps bridge reads additive without auto-promotion side effects', () => {
    const root = setupRuntimeMemoryBridgeRepo();
    const before = fs.readFileSync(path.join(root, '.playbook/memory/knowledge/patterns.json'), 'utf8');

    readRuntimeMemoryEnvelope(root, { limit: 5 });

    const after = fs.readFileSync(path.join(root, '.playbook/memory/knowledge/patterns.json'), 'utf8');
    expect(after).toBe(before);
    expect(fs.existsSync(path.join(root, '.playbook/memory/knowledge/decisions.json'))).toBe(false);
    expect(fs.readdirSync(path.join(root, '.playbook/memory/events')).sort()).toEqual(['event-1.json']);
  });
});
