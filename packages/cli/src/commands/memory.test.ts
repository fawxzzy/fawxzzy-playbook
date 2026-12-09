import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ExitCode } from '../lib/cliContract.js';

const lookupMemoryEventTimeline = vi.fn();
const queryRepositoryEvents = vi.fn();
const listRecentRouteDecisions = vi.fn();
const listLaneTransitionsForRun = vi.fn();
const listWorkerAssignmentsForRun = vi.fn();
const listImprovementSignalsForArtifact = vi.fn();
const lookupMemoryCandidateKnowledge = vi.fn();
const lookupPromotedMemoryKnowledge = vi.fn();
const lookupMemoryCompactionReview = vi.fn();
const reviewMemoryCompaction = vi.fn();
const expandMemoryProvenance = vi.fn();
const loadCandidateKnowledgeById = vi.fn();
const promoteMemoryCandidate = vi.fn();
const retirePromotedKnowledge = vi.fn();
const pruneMemoryKnowledge = vi.fn();
const supersedePromotedKnowledge = vi.fn();
const replayMemoryToCandidates = vi.fn();
const buildMemoryStatus = vi.fn();

vi.mock('@zachariahredfield/playbook-engine', () => ({
  lookupMemoryEventTimeline,
  queryRepositoryEvents,
  listRecentRouteDecisions,
  listLaneTransitionsForRun,
  listWorkerAssignmentsForRun,
  listImprovementSignalsForArtifact,
  lookupMemoryCandidateKnowledge,
  lookupPromotedMemoryKnowledge,
  lookupMemoryCompactionReview,
  reviewMemoryCompaction,
  expandMemoryProvenance,
  loadCandidateKnowledgeById,
  promoteMemoryCandidate,
  retirePromotedKnowledge,
  pruneMemoryKnowledge,
  supersedePromotedKnowledge,
  replayMemoryToCandidates,
  buildMemoryStatus
}));

describe('runMemory', () => {
  it('supports events subcommand and emits json output', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    lookupMemoryEventTimeline.mockReturnValue([{ eventId: 'evt-1' }]);

    const exitCode = await runMemory('/repo', ['events', '--limit', '1'], { format: 'json', quiet: false });
    expect(exitCode).toBe(ExitCode.Success);

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.command).toBe('memory-events');
    expect(payload.events).toHaveLength(1);

    logSpy.mockRestore();
  });

  it('supports show for candidate ids', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    lookupMemoryCandidateKnowledge.mockReturnValue([
      { candidateId: 'cand-1', title: 'Candidate 1', provenance: [{ eventId: 'evt-1', sourcePath: 'events/evt-1.json', fingerprint: 'f' }] }
    ]);
    expandMemoryProvenance.mockReturnValue([{ eventId: 'evt-1', sourcePath: 'events/evt-1.json', fingerprint: 'f', event: { eventId: 'evt-1' } }]);

    const exitCode = await runMemory('/repo', ['show', 'cand-1'], { format: 'json', quiet: false });
    expect(exitCode).toBe(ExitCode.Success);

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.command).toBe('memory-show');
    expect(payload.type).toBe('candidate');
    logSpy.mockRestore();
  });

  it('adds deterministic source metadata to candidates, including interop-derived records', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-memory-candidates-'));

    fs.mkdirSync(path.join(repoRoot, '.playbook', 'memory'), { recursive: true });
    fs.writeFileSync(
      path.join(repoRoot, '.playbook', 'memory', 'candidates.json'),
      `${JSON.stringify({
        interopDerivedCandidates: [
          {
            candidateId: 'cand-interop',
            source: { requestId: 'interop-1', receiptId: 'receipt-1' },
            confidence: { score: 0.82 },
            sourceHash: 'hash-1',
            sourceContractFingerprint: 'contract-fp-1',
            interopFollowupId: 'followup-1',
            eligibilityReason: 'repeated-blocked-runtime-outcome'
          }
        ]
      }, null, 2)}\n`,
      'utf8'
    );
    lookupMemoryCandidateKnowledge.mockReturnValue([
      { candidateId: 'cand-replay', title: 'Replay Candidate' },
      { candidateId: 'cand-interop', title: 'Interop Candidate' }
    ]);

    const exitCode = await runMemory(repoRoot, ['candidates'], { format: 'json', quiet: false });
    expect(exitCode).toBe(ExitCode.Success);

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.command).toBe('memory-candidates');
    expect(payload.candidates).toHaveLength(2);
    expect(payload.candidates[0].source_metadata).toEqual({ source: 'replay', derived_from_interop_followup: false });
    expect(payload.candidates[1].source_metadata).toMatchObject({
      source: 'interop-followup',
      derived_from_interop_followup: true,
      interop_followup: {
        followup_id: 'followup-1',
        request_id: 'interop-1',
        receipt_id: 'receipt-1',
        eligibility_reason: 'repeated-blocked-runtime-outcome',
        confidence_score: 0.82,
        source_hash: 'hash-1',
        source_contract_fingerprint: 'contract-fp-1'
      }
    });
    logSpy.mockRestore();
  });

  it('lists only open candidates by default and shows promoted ones with --include-promoted', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-memory-candidates-promoted-'));
    lookupMemoryCandidateKnowledge.mockImplementation((_root: string, options: { excludePromoted?: boolean }) =>
      options?.excludePromoted
        ? [{ candidateId: 'cand-open', title: 'Open' }]
        : [{ candidateId: 'cand-open', title: 'Open' }, { candidateId: 'cand-promoted', title: 'Promoted' }]
    );

    expect(await runMemory(repoRoot, ['candidates'], { format: 'json', quiet: false })).toBe(ExitCode.Success);
    const open = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(open.candidates.map((entry: { candidateId: string }) => entry.candidateId)).toEqual(['cand-open']);
    expect(open.excludedPromoted).toBe(1);

    expect(await runMemory(repoRoot, ['candidates', '--include-promoted'], { format: 'json', quiet: false })).toBe(ExitCode.Success);
    const all = JSON.parse(String(logSpy.mock.calls[1]?.[0]));
    expect(all.candidates.map((entry: { candidateId: string }) => entry.candidateId)).toEqual(['cand-open', 'cand-promoted']);
    expect(all).not.toHaveProperty('excludedPromoted');
    lookupMemoryCandidateKnowledge.mockReset();
    logSpy.mockRestore();
  });

  it('supports memory candidates source filtering for interop-derived candidates', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-memory-candidates-source-'));

    fs.mkdirSync(path.join(repoRoot, '.playbook', 'memory'), { recursive: true });
    fs.writeFileSync(
      path.join(repoRoot, '.playbook', 'memory', 'candidates.json'),
      `${JSON.stringify({
        interopDerivedCandidates: [{ candidateId: 'cand-interop', source: { requestId: 'interop-2', receiptId: 'receipt-2' } }]
      }, null, 2)}\n`,
      'utf8'
    );
    lookupMemoryCandidateKnowledge.mockReturnValue([
      { candidateId: 'cand-replay', title: 'Replay Candidate' },
      { candidateId: 'cand-interop', title: 'Interop Candidate' }
    ]);

    const exitCode = await runMemory(repoRoot, ['candidates', '--source', 'interop-followup'], { format: 'json', quiet: false });
    expect(exitCode).toBe(ExitCode.Success);

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.filters).toEqual({ source: 'interop-followup' });
    expect(payload.candidates).toHaveLength(1);
    expect(payload.candidates[0].candidateId).toBe('cand-interop');
    expect(payload.candidates[0].source_metadata.source).toBe('interop-followup');
    logSpy.mockRestore();
  });

  it('supports query subcommand filters and emits json output', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    queryRepositoryEvents.mockReturnValue([{ event_id: 'evt-1', run_id: 'run-1', event_type: 'lane_transition' }]);

    const exitCode = await runMemory(
      '/repo',
      ['query', '--event-type', 'lane_transition', '--run-id', 'run-1', '--related-artifact', '.playbook/workset-plan.json'],
      { format: 'json', quiet: false }
    );
    expect(exitCode).toBe(ExitCode.Success);

    expect(queryRepositoryEvents).toHaveBeenCalledWith(
      '/repo',
      expect.objectContaining({ event_type: 'lane_transition', run_id: 'run-1', related_artifact: '.playbook/workset-plan.json' })
    );

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.command).toBe('memory-query');
    expect(payload.events).toHaveLength(1);
    logSpy.mockRestore();
  });

  it('supports query summary views', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    listRecentRouteDecisions.mockReturnValue([{ event_id: 'evt-route-1' }]);
    const routesExit = await runMemory('/repo', ['query', '--view', 'recent-routes', '--limit', '1'], { format: 'json', quiet: false });
    expect(routesExit).toBe(ExitCode.Success);

    listLaneTransitionsForRun.mockReturnValue([]);
    const transitionsExit = await runMemory('/repo', ['query', '--view', 'lane-transitions', '--run-id', 'run-1'], { format: 'json', quiet: false });
    expect(transitionsExit).toBe(ExitCode.Success);

    listWorkerAssignmentsForRun.mockReturnValue([]);
    const workersExit = await runMemory('/repo', ['query', '--view', 'worker-assignments', '--run-id', 'run-1'], { format: 'json', quiet: false });
    expect(workersExit).toBe(ExitCode.Success);

    listImprovementSignalsForArtifact.mockReturnValue([]);
    const improvementsExit = await runMemory(
      '/repo',
      ['query', '--view', 'artifact-improvements', '--related-artifact', '.playbook/workset-plan.json'],
      { format: 'json', quiet: false }
    );
    expect(improvementsExit).toBe(ExitCode.Success);

    logSpy.mockRestore();
  });


  it('supports compaction subcommand and emits json output', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    reviewMemoryCompaction.mockReturnValue({ summary: { totalEntries: 1, discard: 0, attach: 1, merge: 0, newCandidate: 0, explicitPromotionRequired: 1 } });
    lookupMemoryCompactionReview.mockReturnValue([{ reviewId: 'review-1', decision: { decision: 'attach' } }]);

    const exitCode = await runMemory('/repo', ['compaction', '--decision', 'attach'], { format: 'json', quiet: false });
    expect(exitCode).toBe(ExitCode.Success);
    expect(reviewMemoryCompaction).toHaveBeenCalledWith('/repo');
    expect(lookupMemoryCompactionReview).toHaveBeenCalledWith('/repo', { decision: 'attach', kind: undefined });

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.command).toBe('memory-compaction-review');
    expect(payload.artifactPath).toBe('.playbook/memory/compaction-review.json');
    expect(payload.entries).toHaveLength(1);
    logSpy.mockRestore();
  });

  it('supports promote subcommand with positional candidate id', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    promoteMemoryCandidate.mockReturnValue({
      schemaVersion: '1.0',
      command: 'memory-promote',
      promoted: { knowledgeId: 'decision-1' },
      supersededIds: ['decision-0'],
      artifactPath: '.playbook/memory/knowledge/decisions.json'
    });

    const exitCode = await runMemory('/repo', ['promote', 'cand-1'], { format: 'json', quiet: false });
    expect(exitCode).toBe(ExitCode.Success);
    expect(loadCandidateKnowledgeById).toHaveBeenCalledWith('/repo', 'cand-1');
    expect(promoteMemoryCandidate).toHaveBeenCalledWith('/repo', 'cand-1');

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.command).toBe('memory-promote');
    logSpy.mockRestore();
  });

  it('supports retire subcommand', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    retirePromotedKnowledge.mockReturnValue({
      schemaVersion: '1.0',
      command: 'memory-retire',
      retired: { knowledgeId: 'decision-1' },
      artifactPath: '.playbook/memory/knowledge/decisions.json'
    });

    const exitCode = await runMemory('/repo', ['retire', 'decision-1'], { format: 'json', quiet: false });
    expect(exitCode).toBe(ExitCode.Success);

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.command).toBe('memory-retire');
    logSpy.mockRestore();
  });

  const prunePreview = {
    schemaVersion: '1.0',
    command: 'memory-prune',
    dryRun: true,
    staleCandidatesPruned: 1,
    supersededKnowledgePruned: 1,
    duplicateKnowledgeCollapsed: 0,
    duplicateCandidatesCollapsed: 0,
    updatedArtifacts: ['.playbook/memory/candidates.json', '.playbook/memory/knowledge/patterns.json'],
    items: [
      { artifactPath: '.playbook/memory/candidates.json', id: 'cand-stale', recordType: 'candidate', reason: 'stale-candidate', detail: 'lastSeenAt 2020-01-01T00:00:00.000Z is older than 30 days' },
      { artifactPath: '.playbook/memory/knowledge/patterns.json', id: 'pattern-old', recordType: 'pattern', reason: 'superseded-knowledge', detail: 'superseded by pattern-new' }
    ]
  };

  it('prune is a dry-run preview by default and never passes dryRun=false', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    pruneMemoryKnowledge.mockClear();
    pruneMemoryKnowledge.mockReturnValue(prunePreview);

    const exitCode = await runMemory('/repo', ['prune'], { format: 'json', quiet: false });
    expect(exitCode).toBe(ExitCode.Success);
    expect(pruneMemoryKnowledge).toHaveBeenCalledTimes(1);
    expect(pruneMemoryKnowledge).toHaveBeenCalledWith('/repo', { dryRun: true });

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.command).toBe('memory-prune');
    expect(payload.mode).toBe('dry-run');
    expect(payload.dryRun).toBe(true);
    expect(payload.items).toHaveLength(2);
    expect(payload.applyHint).toContain('--apply');

    pruneMemoryKnowledge.mockClear();
    await runMemory('/repo', ['prune', '--dry-run'], { format: 'json', quiet: false });
    expect(pruneMemoryKnowledge).toHaveBeenCalledWith('/repo', { dryRun: true });
    logSpy.mockRestore();
  });

  it('prune --apply performs the deletion and reports apply mode', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    pruneMemoryKnowledge.mockClear();
    pruneMemoryKnowledge.mockReturnValue({ ...prunePreview, dryRun: false });

    const exitCode = await runMemory('/repo', ['prune', '--apply'], { format: 'json', quiet: false });
    expect(exitCode).toBe(ExitCode.Success);
    expect(pruneMemoryKnowledge).toHaveBeenCalledWith('/repo', { dryRun: false });

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.mode).toBe('apply');
    expect(payload.applyHint).toBeUndefined();
    logSpy.mockRestore();
  });

  it('prune text output lists each record with its reason', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    pruneMemoryKnowledge.mockReturnValue(prunePreview);

    const exitCode = await runMemory('/repo', ['prune'], { format: 'text', quiet: false });
    expect(exitCode).toBe(ExitCode.Success);

    const output = String(logSpy.mock.calls[0]?.[0]);
    expect(output).toContain('dry-run; nothing was changed');
    expect(output).toContain('[stale-candidate] cand-stale');
    expect(output).toContain('[superseded-knowledge] pattern-old');
    expect(output).toContain('Re-run with --apply');
    logSpy.mockRestore();
  });

  it('prune rejects --apply combined with --dry-run without touching memory', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    pruneMemoryKnowledge.mockClear();

    const exitCode = await runMemory('/repo', ['prune', '--apply', '--dry-run'], { format: 'json', quiet: false });
    expect(exitCode).toBe(ExitCode.Failure);
    expect(pruneMemoryKnowledge).not.toHaveBeenCalled();

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.command).toBe('memory-prune');
    expect(payload.error).toContain('mutually exclusive');
    logSpy.mockRestore();
  });

  it('supports supersede subcommand with --by in either argument order', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    supersedePromotedKnowledge.mockClear();
    supersedePromotedKnowledge.mockReturnValue({
      schemaVersion: '1.0',
      command: 'memory-supersede',
      superseded: { knowledgeId: 'decision-old', status: 'superseded', supersededBy: ['decision-new'] },
      successor: { knowledgeId: 'decision-new', supersedes: ['decision-old'] },
      artifactPath: '.playbook/memory/knowledge/decisions.json'
    });

    expect(await runMemory('/repo', ['supersede', 'decision-old', '--by', 'decision-new'], { format: 'json', quiet: false })).toBe(ExitCode.Success);
    expect(supersedePromotedKnowledge).toHaveBeenLastCalledWith('/repo', 'decision-old', 'decision-new');
    expect(await runMemory('/repo', ['supersede', '--by=decision-new', 'decision-old'], { format: 'json', quiet: false })).toBe(ExitCode.Success);
    expect(supersedePromotedKnowledge).toHaveBeenLastCalledWith('/repo', 'decision-old', 'decision-new');
    expect(await runMemory('/repo', ['supersede', '--by', 'decision-new', 'decision-old'], { format: 'json', quiet: false })).toBe(ExitCode.Success);
    expect(supersedePromotedKnowledge).toHaveBeenLastCalledWith('/repo', 'decision-old', 'decision-new');

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.command).toBe('memory-supersede');
    expect(payload.superseded.supersededBy).toEqual(['decision-new']);
    logSpy.mockRestore();
  });

  it('supersede usage errors fail without mutating', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    supersedePromotedKnowledge.mockClear();

    const cases: Array<[string[], string]> = [
      [['supersede'], 'missing required <knowledge-id>'],
      [['supersede', 'decision-old'], 'missing required --by'],
      [['supersede', 'decision-old', '--by'], 'missing required --by'],
      [['supersede', '--by', 'decision-new'], 'missing required <knowledge-id>'],
      [['supersede', 'decision-old', '--by', 'decision-old'], 'must be different records']
    ];

    for (const [args, message] of cases) {
      logSpy.mockClear();
      expect(await runMemory('/repo', args, { format: 'json', quiet: false })).toBe(ExitCode.Failure);
      const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
      expect(payload.command).toBe('memory-supersede');
      expect(payload.error).toContain(message);
    }
    expect(supersedePromotedKnowledge).not.toHaveBeenCalled();
    logSpy.mockRestore();
  });

  it('supersede surfaces engine errors as failures', async () => {
    const { runMemory } = await import('./memory.js');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    supersedePromotedKnowledge.mockImplementation(() => {
      throw new Error('playbook memory supersede: incompatible knowledge kinds cannot be superseded');
    });

    const exitCode = await runMemory('/repo', ['supersede', 'pattern-1', '--by', 'decision-1'], { format: 'text', quiet: false });
    expect(exitCode).toBe(ExitCode.Failure);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('incompatible knowledge kinds'));
    supersedePromotedKnowledge.mockReset();
    errorSpy.mockRestore();
  });

  it('supports outcome-feedback subcommand and emits deterministic read-only summary', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-memory-outcome-feedback-'));

    fs.mkdirSync(path.join(repoRoot, '.playbook'), { recursive: true });
    fs.writeFileSync(
      path.join(repoRoot, '.playbook', 'outcome-feedback.json'),
      `${JSON.stringify({
        schemaVersion: '1.0',
        kind: 'playbook-outcome-feedback',
        command: 'outcome-feedback',
        outcomeCounts: { success: 1, 'bounded-failure': 1, 'blocked-policy': 0, 'rollback-deactivation': 0, 'later-regression': 0 },
        outcomes: [
          {
            outcomeId: 'outcome-1',
            outcomeClass: 'success',
            sourceType: 'execution-receipt',
            sourceRef: 'prompt_results/prompt-1',
            observedAt: '2026-04-03T00:00:00.000Z',
            provenanceRefs: ['.playbook/execution-receipt.json', 'receipt:prompt-1'],
            candidateSignals: {
              confidenceUpdate: { direction: 'up', magnitude: 0.1, rationale: 'success' },
              triggerQualityNotes: ['good trigger'],
              staleKnowledgeFlags: [],
              trendUpdates: ['success trend']
            }
          },
          {
            outcomeId: 'outcome-2',
            outcomeClass: 'bounded-failure',
            sourceType: 'remediation-history',
            sourceRef: 'runs/run-2',
            observedAt: '2026-04-03T01:00:00.000Z',
            provenanceRefs: ['.playbook/test-autofix-history.json', 'run:run-2'],
            candidateSignals: {
              confidenceUpdate: { direction: 'down', magnitude: 0.2, rationale: 'bounded failure' },
              triggerQualityNotes: ['review trigger'],
              staleKnowledgeFlags: ['possible stale rule'],
              trendUpdates: ['failure trend']
            }
          }
        ],
        governance: { candidateOnly: true, autoPromotion: false, autoMutation: false, reviewRequired: true }
      }, null, 2)}\n`,
      'utf8'
    );

    const exitCode = await runMemory(repoRoot, ['outcome-feedback'], { format: 'json', quiet: false });
    expect(exitCode).toBe(ExitCode.Success);

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.command).toBe('memory-outcome-feedback');
    expect(payload.outcome_counts.success).toBe(1);
    expect(payload.signals.stale_knowledge).toEqual(['possible stale rule']);
    expect(payload.provenance_refs).toEqual([
      '.playbook/execution-receipt.json',
      '.playbook/test-autofix-history.json',
      'receipt:prompt-1',
      'run:run-2'
    ]);
    expect(payload.next_review_action).toContain('stale-knowledge');
    expect(payload.governance).toEqual({
      candidate_only: true,
      auto_promotion: false,
      auto_mutation: false,
      review_required: true
    });
    logSpy.mockRestore();
  });

  it('supports policy-improvement subcommand and emits deterministic candidate-only summary', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-memory-policy-improvement-'));

    fs.mkdirSync(path.join(repoRoot, '.playbook'), { recursive: true });
    fs.writeFileSync(
      path.join(repoRoot, '.playbook', 'policy-improvement.json'),
      `${JSON.stringify({
        schemaVersion: '1.0',
        kind: 'policy-improvement',
        reviewOnly: true,
        proposalOnly: true,
        authority: { mutation: 'read-only', promotion: 'review-required', ruleMutation: 'forbidden' },
        candidateRankingAdjustments: [
          {
            candidateId: 'candidate:a',
            adjustmentDirection: 'demote',
            adjustmentMagnitude: 0.6,
            rationale: 'blocked evidence',
            provenanceRefs: ['.playbook/policy-evaluation.json#evaluations'],
            reviewRequired: true
          }
        ],
        prioritizationImprovementSuggestions: [
          {
            suggestionId: 'priority:blockers-first',
            priority: 'high',
            summary: 'review blockers first',
            provenanceRefs: ['.playbook/remediation-status.json#blocked_signatures'],
            reviewRequired: true
          }
        ],
        repeatedBlockerInfluence: [
          {
            blockerKey: 'sig-a',
            blockerType: 'failure-signature',
            occurrences: 3,
            influenceScore: 0.6,
            recommendation: 'keep in review lane',
            provenanceRefs: ['.playbook/remediation-status.json#telemetry/blocked_signature_rollup/sig-a'],
            reviewRequired: true
          }
        ],
        confidenceTrendNotes: [
          {
            noteId: 'trend:a',
            trend: 'declining',
            confidenceDelta: -0.2,
            summary: 'confidence down',
            provenanceRefs: ['.playbook/outcome-feedback.json#outcomes'],
            reviewRequired: true
          }
        ],
        reviewRequiredFlags: {
          requiresHumanReview: true,
          candidateOnly: true,
          noDirectPolicyMutation: true,
          noRuleMutation: true,
          noExecutionSideEffects: true
        },
        provenanceRefs: ['.playbook/policy-evaluation.json#evaluations']
      }, null, 2)}\n`,
      'utf8'
    );

    const exitCode = await runMemory(repoRoot, ['policy-improvement'], { format: 'json', quiet: false });
    expect(exitCode).toBe(ExitCode.Success);

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.command).toBe('memory-policy-improvement');
    expect(payload.candidate_ranking_adjustments).toHaveLength(1);
    expect(payload.authority.mutation).toBe('read-only');
    expect(payload.authority.rule_mutation).toBe('forbidden');
    expect(payload.repeated_blocker_influence[0].occurrences).toBe(3);
    logSpy.mockRestore();
  });

  it('returns deterministic failure envelope when outcome-feedback artifact is missing', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-memory-outcome-feedback-missing-'));

    const exitCode = await runMemory(repoRoot, ['outcome-feedback'], { format: 'json', quiet: false });
    expect(exitCode).toBe(ExitCode.Failure);

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.command).toBe('memory-outcome-feedback');
    expect(payload.error).toContain('missing required artifact .playbook/outcome-feedback.json');
    logSpy.mockRestore();
  });

  it('supports pressure subcommand and emits filtered recommended actions', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-memory-pressure-'));

    fs.mkdirSync(path.join(repoRoot, '.playbook'), { recursive: true });
    fs.writeFileSync(
      path.join(repoRoot, '.playbook', 'memory-pressure.json'),
      `${JSON.stringify({
        schemaVersion: '1.0',
        kind: 'playbook-memory-pressure-status',
        command: 'memory-pressure-evaluate',
        score: { normalized: 0.82 },
        band: 'pressure',
        policy: { watermarks: { warm: 0.6, pressure: 0.8, critical: 0.95 }, hysteresis: 0.05 },
        usage: { usedBytes: 2048, fileCount: 11, eventCount: 7 },
        classes: { canonical: ['a'], compactable: ['b', 'c'], disposable: ['d', 'e', 'f'] }
      }, null, 2)}\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(repoRoot, '.playbook', 'memory-pressure-plan.json'),
      `${JSON.stringify({
        schemaVersion: '1.0',
        kind: 'playbook-memory-pressure-plan',
        command: 'memory-pressure-plan',
        recommendedByBand: {
          warm: [{ action: 'dedupe' }],
          pressure: [{ action: 'summarize', reason: 'r1', targets: ['.playbook/memory/events/1.json'] }, { action: 'compact', reason: 'r2', targets: ['.playbook/memory/index.json'] }],
          critical: [{ action: 'evict', reason: 'r3', targets: ['.playbook/memory/events/2.json'], requiresSummary: true }]
        }
      }, null, 2)}\n`,
      'utf8'
    );

    const exitCode = await runMemory(repoRoot, ['pressure', '--action', 'compact'], { format: 'json', quiet: false });
    expect(exitCode).toBe(ExitCode.Success);

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.command).toBe('memory-pressure');
    expect(payload.band).toBe('pressure');
    expect(payload.ordered_recommended_actions).toEqual([{ action: 'compact', reason: 'r2', targets: ['.playbook/memory/index.json'] }]);
    expect(payload.retention_classes_summary).toEqual({ canonical: 1, compactable: 2, disposable: 3 });
    logSpy.mockRestore();
  });

  it('returns deterministic failure envelope when pressure artifacts are missing', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-memory-pressure-missing-'));

    const exitCode = await runMemory(repoRoot, ['pressure'], { format: 'json', quiet: false });
    expect(exitCode).toBe(ExitCode.Failure);

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.command).toBe('memory-pressure');
    expect(payload.error).toContain('missing required artifact .playbook/memory-pressure.json');
    logSpy.mockRestore();
  });

  it('supports pressure followups subcommand with deterministic filters', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-memory-pressure-followups-'));

    fs.mkdirSync(path.join(repoRoot, '.playbook'), { recursive: true });
    fs.writeFileSync(
      path.join(repoRoot, '.playbook', 'memory-pressure-followups.json'),
      `${JSON.stringify({
        schemaVersion: '1.0',
        kind: 'playbook-memory-pressure-followups',
        command: 'memory-pressure-followups',
        currentBand: 'pressure',
        retentionClasses: {
          canonical: ['.playbook/memory/knowledge/decisions.json'],
          compactable: ['.playbook/memory/events/1.json', '.playbook/memory/index.json'],
          disposable: ['.playbook/tmp/a.json']
        },
        rowsByBand: {
          warm: [{ followupId: 'f-w-1', action: 'dedupe', priority: 'P3', reason: 'w', targets: ['.playbook/memory/events/1.json'], excludedCanonicalTargets: [] }],
          pressure: [
            {
              followupId: 'f-p-1',
              action: 'summarize',
              priority: 'P1',
              reason: 'p1',
              targets: ['.playbook/memory/events/1.json'],
              excludedCanonicalTargets: ['.playbook/memory/knowledge/decisions.json']
            },
            { followupId: 'f-p-2', action: 'compact', priority: 'P2', reason: 'p2', targets: ['.playbook/memory/index.json'], excludedCanonicalTargets: [] }
          ],
          critical: [{ followupId: 'f-c-1', action: 'evict-disposable', priority: 'P4', reason: 'c', targets: ['.playbook/tmp/a.json'], excludedCanonicalTargets: [] }]
        }
      }, null, 2)}\n`,
      'utf8'
    );

    const exitCode = await runMemory(
      repoRoot,
      ['pressure', 'followups', '--band', 'pressure', '--action', 'compact', '--class', 'compactable'],
      { format: 'json', quiet: false }
    );
    expect(exitCode).toBe(ExitCode.Success);

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.command).toBe('memory-pressure-followups');
    expect(payload.current_band).toBe('pressure');
    expect(payload.followups).toHaveLength(1);
    expect(payload.followups[0].followupId).toBe('f-p-2');
    expect(payload.top_recommended_actions).toEqual([{ action: 'compact', count: 1 }]);
    expect(payload.affected_targets).toEqual(['.playbook/memory/index.json']);
    logSpy.mockRestore();
  });

  it('returns deterministic failure envelope when pressure followups artifact is missing', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-memory-pressure-followups-missing-'));

    const exitCode = await runMemory(repoRoot, ['pressure', 'followups'], { format: 'json', quiet: false });
    expect(exitCode).toBe(ExitCode.Failure);

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.command).toBe('memory-pressure');
    expect(payload.error).toContain('missing required artifact .playbook/memory-pressure-followups.json');
    logSpy.mockRestore();
  });

  it('supports replay-promotion subcommand and emits full read-only lifecycle contract', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-memory-replay-promotion-'));

    fs.mkdirSync(path.join(repoRoot, '.playbook'), { recursive: true });
    fs.writeFileSync(
      path.join(repoRoot, '.playbook', 'replay-promotion-system.json'),
      `${JSON.stringify({
        schemaVersion: '1.0',
        kind: 'playbook-replay-promotion-system',
        generatedAt: '1970-01-01T00:00:00.000Z',
        replay_candidate_inventory: { path: '.playbook/memory/replay-candidates.json', count: 3, byKind: { decision: 2, pattern: 1 }, candidateIds: ['cand-1', 'cand-2', 'cand-3'] },
        consolidation_candidate_inventory: { path: '.playbook/memory/consolidation-candidates.json', count: 2, reviewRequired: 2, alreadyPromotedMatch: 0, candidateIds: ['cons-1', 'cons-2'] },
        compaction_review_buckets: {
          path: '.playbook/memory/compaction-review.json',
          total: 4,
          buckets: { discard: 1, attach: 1, merge: 1, new_candidate: 1 },
          reviewIds: ['rev-1', 'rev-2', 'rev-3', 'rev-4']
        },
        salience_review_required_status: {
          replaySalience: { max: 0.9, min: 0.2, average: 0.567 },
          reviewRequired: { replay: 3, consolidation: 2, compaction: 1 }
        },
        promotion_boundaries: {
          candidateOnly: { replay: 3, consolidation: 2, compaction: 4 },
          promotionReady: { consolidationEligible: 2, compactionNewCandidate: 1 },
          explicitAuthority: { mutation: 'read-only', promotion: 'review-required', autoPromotion: false }
        },
        lifecycle_state_summaries: {
          candidates: 3,
          promoted: 5,
          stale: 1,
          superseded: 2,
          retired: 0,
          byState: { candidate: 3, promoted: 5, stale: 1, superseded: 2, retired: 0 }
        },
        provenance_refs_end_to_end: {
          replayCandidateIds: ['cand-1', 'cand-2', 'cand-3'],
          consolidationCandidateIds: ['cons-1', 'cons-2'],
          compactionReviewIds: ['rev-1', 'rev-2', 'rev-3', 'rev-4'],
          promotedKnowledgeIds: ['knowledge-1', 'knowledge-2'],
          lifecycleRecommendationIds: ['life-1'],
          eventRefs: ['evt-1:.playbook/memory/events/evt-1.json']
        }
      }, null, 2)}\n`,
      'utf8'
    );

    const exitCode = await runMemory(repoRoot, ['replay-promotion'], { format: 'json', quiet: false });
    expect(exitCode).toBe(ExitCode.Success);

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.command).toBe('memory-replay-promotion');
    expect(payload.status).toBe('review-required');
    expect(payload.replay_promote_summary_counts).toEqual({ replay_candidates: 3, promotion_ready: 3, promoted: 5 });
    expect(payload.top_review_required_boundaries[0]).toEqual({ boundary: 'replay', count: 3 });
    expect(payload.replay_promotion_system.kind).toBe('playbook-replay-promotion-system');
    logSpy.mockRestore();
  });

  it('supports replay-promotion lightweight state and bucket filters', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-memory-replay-promotion-filter-'));

    fs.mkdirSync(path.join(repoRoot, '.playbook'), { recursive: true });
    fs.writeFileSync(
      path.join(repoRoot, '.playbook', 'replay-promotion-system.json'),
      `${JSON.stringify({
        schemaVersion: '1.0',
        kind: 'playbook-replay-promotion-system',
        generatedAt: '1970-01-01T00:00:00.000Z',
        replay_candidate_inventory: { count: 5 },
        consolidation_candidate_inventory: { count: 4 },
        compaction_review_buckets: { total: 9 },
        salience_review_required_status: { reviewRequired: { replay: 2, consolidation: 3, compaction: 1 } },
        promotion_boundaries: { promotionReady: { consolidationEligible: 4, compactionNewCandidate: 2 } },
        lifecycle_state_summaries: { byState: { candidate: 7, promoted: 10, stale: 1, superseded: 2 } }
      }, null, 2)}\n`,
      'utf8'
    );

    const exitCode = await runMemory(repoRoot, ['replay-promotion', '--state', 'promotion-ready', '--bucket', 'compaction'], {
      format: 'json',
      quiet: false
    });
    expect(exitCode).toBe(ExitCode.Success);

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.filters).toEqual({ state: 'promotion-ready', bucket: 'compaction' });
    expect(payload.state_inventory).toEqual({ 'promotion-ready': 6 });
    expect(payload.bucket_inventory).toEqual({ compaction: 9 });
    logSpy.mockRestore();
  });

  it('returns deterministic failure envelope when replay-promotion artifact is missing', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-memory-replay-promotion-missing-'));

    const exitCode = await runMemory(repoRoot, ['replay-promotion'], { format: 'json', quiet: false });
    expect(exitCode).toBe(ExitCode.Failure);

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.command).toBe('memory-replay-promotion');
    expect(payload.error).toContain('missing required artifact .playbook/replay-promotion-system.json');
    logSpy.mockRestore();
  });

  it('returns deterministic failure envelope for unsupported subcommands', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const exitCode = await runMemory('/repo', ['unknown-subcommand'], { format: 'json', quiet: false });
    expect(exitCode).toBe(ExitCode.Failure);

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.command).toBe('memory-unknown-subcommand');
    expect(payload.error).toContain('unsupported subcommand');
    expect(payload.error).toContain('replay, status');
    logSpy.mockRestore();
  });

  it('memory replay emits the replay artifact as one JSON document with the written artifact paths', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    replayMemoryToCandidates.mockReturnValue({
      schemaVersion: '1.0',
      command: 'memory-replay',
      totalEvents: 3,
      clustersEvaluated: 2,
      threshold: { minRecurrence: 2, maxCandidates: 50, belowThresholdClusters: 1, belowThresholdUnits: 1, overCapClusters: 0 },
      candidates: [{ candidateId: 'cand-1', kind: 'invariant', title: 'Rule: one', salienceScore: 9.5, sources: ['note-lessons'] }]
    });

    const exitCode = await runMemory('/repo', ['replay', '--json'], { format: 'json', quiet: false });

    expect(exitCode).toBe(ExitCode.Success);
    expect(replayMemoryToCandidates).toHaveBeenCalledWith('/repo');
    expect(logSpy).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload).toMatchObject({
      command: 'memory-replay',
      totalEvents: 3,
      artifacts: { replayCandidates: '.playbook/memory/replay-candidates.json', candidates: '.playbook/memory/candidates.json' },
      candidates: [{ candidateId: 'cand-1' }]
    });
    logSpy.mockRestore();
  });

  it('memory replay text output reports the gate, every source with skipped reasons, and the top candidates', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const old = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
    replayMemoryToCandidates.mockReturnValue({
      totalEvents: 4,
      clustersEvaluated: 3,
      sources: {
        'note-lessons': { status: 'read', filesRead: 2, unitsFound: 2, unitsIgnored: 1, skipped: [] },
        'learn-draft': { status: 'unreadable', filesRead: 0, unitsFound: 0, unitsIgnored: 0, skipped: [{ path: '.playbook/knowledge/candidates.json', reason: 'invalid JSON: x' }] }
      },
      threshold: { minRecurrence: 2, maxCandidates: 50, belowThresholdClusters: 2, belowThresholdUnits: 3, overCapClusters: 0 },
      candidates: [{ candidateId: 'cand-2', kind: 'failure_mode', title: 'lane_transition blocked: x', salienceScore: 18.3, sources: ['repository-events'], lastSeenAt: old }]
    });

    const exitCode = await runMemory('/repo', ['replay'], { format: 'text', quiet: false });

    expect(exitCode).toBe(ExitCode.Success);
    expect(String(logSpy.mock.calls[0]?.[0]).split('\n')).toEqual([
      'Replayed memory into 1 candidates (.playbook/memory/candidates.json). 2 clusters (3 items) stayed below the recurrence gate of 2; 0 over the cap.',
      '1 candidates were last seen over 30 days ago; memory candidates shows them with --include-stale.',
      'Sources:',
      '  note-lessons: read, 2 files, 2 items, 1 ignored',
      '  learn-draft: unreadable, 0 files, 0 items, 0 ignored',
      '    skipped .playbook/knowledge/candidates.json: invalid JSON: x',
      'Top candidates:',
      '  cand-2 failure_mode 18.3 [repository-events] lane_transition blocked: x',
      'Review with: playbook memory candidates, then playbook memory promote <candidate-id> (human-only).'
    ]);
    logSpy.mockRestore();
  });

  it('memory replay returns the failure envelope when the engine throws', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    replayMemoryToCandidates.mockImplementation(() => {
      throw new Error('disk full');
    });

    const exitCode = await runMemory('/repo', ['replay'], { format: 'json', quiet: false });

    expect(exitCode).toBe(ExitCode.Failure);
    expect(JSON.parse(String(logSpy.mock.calls[0]?.[0]))).toEqual({ schemaVersion: '1.0', command: 'memory-replay', error: 'disk full' });
    replayMemoryToCandidates.mockReset();
    logSpy.mockRestore();
  });

  it('memory status emits counts as JSON and a readable text summary', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    buildMemoryStatus.mockReturnValue({
      schemaVersion: '1.0',
      kind: 'playbook-memory-status',
      command: 'memory-status',
      events: { repository: { total: 3, byType: { execution_outcome: 1, lane_transition: 2 }, unreadable: 1 }, temporal: 0 },
      noteLessons: { files: 2, lessons: 5, ignored: 1 },
      candidates: { path: '.playbook/memory/candidates.json', present: true, total: 2, open: 1, promoted: 1, byKind: { failure_mode: 2 }, bySource: { 'repository-events': 2 } },
      knowledge: { total: 1, byKind: { invariant: 1 }, byStatus: { active: 1 } },
      lastReplay: { path: '.playbook/memory/replay-candidates.json', at: '2026-12-09T00:00:00.000Z' }
    });

    expect(await runMemory('/repo', ['status', '--json'], { format: 'json', quiet: false })).toBe(ExitCode.Success);
    expect(JSON.parse(String(logSpy.mock.calls[0]?.[0]))).toMatchObject({ command: 'memory-status', knowledge: { total: 1 }, lastReplay: { at: '2026-12-09T00:00:00.000Z' } });

    expect(await runMemory('/repo', ['status'], { format: 'text', quiet: false })).toBe(ExitCode.Success);
    expect(String(logSpy.mock.calls[1]?.[0]).split('\n')).toEqual([
      'Repository events: 3 (execution_outcome 1, lane_transition 2), 1 unreadable',
      'Temporal events: 0',
      'Note lessons: 5 in 2 note files (1 ignored)',
      'Replay candidates: 1 open, 1 already promoted (2 queued: failure_mode 2)',
      'Promoted knowledge: 1 (invariant 1)',
      'Last replay: 2026-12-09T00:00:00.000Z'
    ]);
    expect(buildMemoryStatus).toHaveBeenCalledWith('/repo');
    logSpy.mockRestore();
  });

  // An option value before or after the subcommand was read as the subcommand or the id
  // (`memory --format json status` ran nothing; `memory retire --reason "dup" k-1` retired "dup").
  it('reads the subcommand and ids past option values', async () => {
    const { runMemory } = await import('./memory.js');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    buildMemoryStatus.mockReturnValue({
      events: { repository: { total: 0, byType: {}, unreadable: 0 }, temporal: 0 },
      noteLessons: { files: 0, lessons: 0, ignored: 0 },
      candidates: { present: false, total: 0, byKind: {} },
      knowledge: { total: 0, byKind: {} },
      lastReplay: { at: null }
    });
    lookupMemoryCandidateKnowledge.mockReturnValue([{ candidateId: 'cand-1', title: 'Candidate 1', provenance: [] }]);
    expandMemoryProvenance.mockReturnValue([]);
    retirePromotedKnowledge.mockReturnValue({ knowledgeId: 'k-1' });
    promoteMemoryCandidate.mockReturnValue({ artifactPath: '.playbook/memory/knowledge/patterns.json' });
    const lastPayload = () => JSON.parse(String(logSpy.mock.calls.at(-1)?.[0]));

    expect(await runMemory('/repo', ['--format', 'json', 'status'], { format: 'json', quiet: false })).toBe(ExitCode.Success);
    expect(buildMemoryStatus).toHaveBeenCalledWith('/repo');

    expect(await runMemory('/repo', ['show', '--format', 'json', 'cand-1'], { format: 'json', quiet: false })).toBe(ExitCode.Success);
    expect(lastPayload()).toMatchObject({ command: 'memory-show', id: 'cand-1' });

    retirePromotedKnowledge.mockClear();
    expect(await runMemory('/repo', ['retire', '--reason', 'duplicate entry', 'k-1'], { format: 'json', quiet: false })).toBe(ExitCode.Success);
    expect(retirePromotedKnowledge).toHaveBeenCalledWith('/repo', 'k-1', { reason: 'duplicate entry' });

    promoteMemoryCandidate.mockClear();
    expect(await runMemory('/repo', ['promote', '--out', 'x.json', 'cand-1'], { format: 'json', quiet: false })).toBe(ExitCode.Success);
    expect(promoteMemoryCandidate).toHaveBeenCalledWith('/repo', 'cand-1');

    expect(await runMemory('/repo', ['pressure', '--format', 'json', 'followups'], { format: 'json', quiet: false })).toBe(ExitCode.Failure);
    expect(lastPayload().error).toContain('followups: missing required artifact');
    logSpy.mockRestore();
  });

});
