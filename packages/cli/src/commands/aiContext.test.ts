import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExitCode } from '../lib/cliContract.js';
import { listRegisteredCommands } from './index.js';
import { runAiContext } from './aiContext.js';
import { writeMemoryCandidates, writePromotedPatternKnowledge } from '../../test/fixtures/promotedMemory.js';

const repos: string[] = [];

const createRepo = (): string => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-context-'));
  repos.push(root);
  return root;
};

afterEach(() => {
  while (repos.length > 0) {
    const root = repos.pop();
    if (root) fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('runAiContext', () => {
  it('prints JSON output with required AI bootstrap fields', async () => {
    const repo = createRepo();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const exitCode = await runAiContext(repo, { format: 'json', quiet: false });

    expect(exitCode).toBe(ExitCode.Success);
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0])) as Record<string, unknown>;

    expect(payload.schemaVersion).toBe('1.0');
    expect(payload.command).toBe('ai-context');

    const repoMeta = payload.repo as Record<string, unknown>;
    expect(repoMeta.architecture).toBe('modular-monolith');
    expect(repoMeta.localCliPreferred).toBe(true);

    const repositoryIntelligence = payload.repositoryIntelligence as Record<string, unknown>;
    expect(repositoryIntelligence.moduleDigestsArtifact).toBe('.playbook/module-digests.json');
    expect(repositoryIntelligence.moduleDigestsAvailable).toBe(false);
    expect(repositoryIntelligence.moduleDigestCount).toBe(0);

    const controlPlaneArtifacts = payload.controlPlaneArtifacts as Record<string, unknown>;
    expect(controlPlaneArtifacts.policyEvaluation).toBe('.playbook/policy-evaluation.json');
    expect(controlPlaneArtifacts.policyApplyResult).toBe('.playbook/policy-apply-result.json');
    expect(controlPlaneArtifacts.session).toBe('.playbook/session.json');
    expect(controlPlaneArtifacts.cycleState).toBe('.playbook/cycle-state.json');
    expect(controlPlaneArtifacts.cycleHistory).toBe('.playbook/cycle-history.json');
    expect(controlPlaneArtifacts.improvementCandidates).toBe('.playbook/improvement-candidates.json');
    expect(controlPlaneArtifacts.prReview).toBe('.playbook/pr-review.json');

    const runtimeManifests = payload.runtimeManifests as Record<string, unknown>;
    expect(runtimeManifests.artifact).toBe('.playbook/runtime-manifests.json');
    expect(runtimeManifests.manifestsCount).toBe(0);
    expect(runtimeManifests.manifests).toEqual([]);

    const operatingLadder = payload.operatingLadder as Record<string, unknown>;
    expect(operatingLadder.preferredCommandOrder).toEqual([
      'ai-context',
      'ai-contract',
      'context',
      'index',
      'query',
      'explain',
      'ask --repo-context',
      'rules',
      'verify',
      'direct-file-inspection-if-needed'
    ]);

    const riskAwareContext = payload.riskAwareContext as Record<string, unknown> | null;
    expect(riskAwareContext).toBeNull();

    const guidance = payload.guidance as Record<string, unknown>;
    expect(guidance.preferPlaybookCommands).toBe(true);
    const memoryCommandFamily = guidance.memoryCommandFamily as Record<string, unknown>;
    expect(memoryCommandFamily.available).toBe(true);
    expect(memoryCommandFamily.preferredCommands).toEqual([
      'memory events --json',
      'memory knowledge --json',
      'memory candidates --json'
    ]);
    expect(guidance.promotedKnowledgeGuidance).toBeTruthy();
    expect(guidance.candidateKnowledgeGuidance).toBeTruthy();

    logSpy.mockRestore();
  });

  it('reports absent memory artifacts as zero counts with present false', async () => {
    const repo = createRepo();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await runAiContext(repo, { format: 'json', quiet: false });

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.memoryState).toEqual({
      promotedKnowledge: {
        store: '.playbook/memory/knowledge',
        totalActive: 0,
        byKind: {
          decision: { artifact: '.playbook/memory/knowledge/decisions.json', present: false, readable: true, entries: 0, active: 0 },
          pattern: { artifact: '.playbook/memory/knowledge/patterns.json', present: false, readable: true, entries: 0, active: 0 },
          failure_mode: { artifact: '.playbook/memory/knowledge/failure-modes.json', present: false, readable: true, entries: 0, active: 0 },
          invariant: { artifact: '.playbook/memory/knowledge/invariants.json', present: false, readable: true, entries: 0, active: 0 }
        }
      },
      pendingCandidates: {
        memoryReplay: { artifact: '.playbook/memory/candidates.json', present: false, readable: true, count: 0 },
        patternReview: { artifact: '.playbook/pattern-review-queue.json', present: false, readable: true, count: 0 }
      }
    });

    logSpy.mockRestore();
  });

  it('counts promoted knowledge by kind and pending candidates from the artifacts on disk', async () => {
    const repo = createRepo();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await runAiContext(repo, { format: 'json', quiet: false });
    writePromotedPatternKnowledge(repo);
    writeMemoryCandidates(repo, ['pattern-review:candidate-workouts:abc', 'cand-pending-a', 'cand-pending-b']);
    const queuePath = path.join(repo, '.playbook', 'pattern-review-queue.json');
    fs.writeFileSync(queuePath, JSON.stringify({ schemaVersion: '1.0', kind: 'playbook-pattern-review-queue', generatedAt: '2026-01-01T00:00:00.000Z', candidates: [{ id: 'candidate-x' }] }));
    const decisionsPath = path.join(repo, '.playbook', 'memory', 'knowledge', 'decisions.json');
    fs.writeFileSync(decisionsPath, '{ broken');

    await runAiContext(repo, { format: 'json', quiet: false });

    const memoryState = JSON.parse(String(logSpy.mock.calls[1]?.[0])).memoryState;
    expect(memoryState.promotedKnowledge.totalActive).toBe(1);
    expect(memoryState.promotedKnowledge.byKind.pattern).toEqual({
      artifact: '.playbook/memory/knowledge/patterns.json',
      present: true,
      readable: true,
      entries: 2,
      active: 1
    });
    expect(memoryState.promotedKnowledge.byKind.decision).toEqual({
      artifact: '.playbook/memory/knowledge/decisions.json',
      present: true,
      readable: false,
      entries: 0,
      active: 0
    });
    expect(memoryState.pendingCandidates.memoryReplay).toEqual({ artifact: '.playbook/memory/candidates.json', present: true, readable: true, count: 2 });
    expect(memoryState.pendingCandidates.patternReview).toEqual({ artifact: '.playbook/pattern-review-queue.json', present: true, readable: true, count: 1 });

    logSpy.mockClear();
    await runAiContext(repo, { format: 'text', quiet: false });
    const lines = logSpy.mock.calls.map((call) => String(call[0]));
    expect(lines).toContain('Promoted knowledge entries (active): 1 (decision 0, pattern 1, failure_mode 0, invariant 0)');
    expect(lines).toContain('Pending candidates: memory replay 2, pattern review 1');

    logSpy.mockRestore();
  });

  it('names only registered commands and the memory read-back loop in its memory guidance', async () => {
    const repo = createRepo();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await runAiContext(repo, { format: 'json', quiet: false });

    const guidance = JSON.parse(String(logSpy.mock.calls[0]?.[0])).guidance;
    const text = `${guidance.promotedKnowledgeGuidance} ${guidance.candidateKnowledgeGuidance}`;
    for (const expected of ['playbook memory replay', 'playbook memory candidates', 'playbook memory promote', '--with-memory']) {
      expect(text, `guidance should name ${expected}`).toContain(expected);
    }
    const registered = new Set(listRegisteredCommands().map((entry) => entry.name));
    const named = [...text.matchAll(/`playbook ([a-z-]+)/g)].map((match) => match[1]);
    expect(named.length).toBeGreaterThan(0);
    for (const command of named) {
      expect(registered.has(command ?? ''), `guidance names unregistered command ${command}`).toBe(true);
    }

    logSpy.mockRestore();
  });

  it('replaces guidance carried by a snapshot cached before the read-back guidance existed', async () => {
    const repo = createRepo();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await runAiContext(repo, { format: 'json', quiet: false });
    const snapshotsDir = path.join(repo, '.playbook', 'context', 'snapshots');
    const snapshotFiles = fs.readdirSync(snapshotsDir);
    expect(snapshotFiles).toHaveLength(1);
    const snapshotPath = path.join(snapshotsDir, snapshotFiles[0] ?? '');
    const staleSnapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
    staleSnapshot.guidance = { promotedKnowledgeGuidance: 'stale', candidateKnowledgeGuidance: 'stale' };
    fs.writeFileSync(snapshotPath, JSON.stringify(staleSnapshot));

    await runAiContext(repo, { format: 'json', quiet: false });

    const payload = JSON.parse(String(logSpy.mock.calls[1]?.[0]));
    expect(payload.guidance.promotedKnowledgeGuidance).toContain('--with-memory');
    expect(payload.guidance.candidateKnowledgeGuidance).toContain('playbook memory replay');
    expect(Object.keys(payload).slice(-2)).toEqual(['memoryState', 'guidance']);

    logSpy.mockRestore();
  });

  it('consumes existing runtime-manifests artifact without mutating it', async () => {
    const repo = createRepo();
    const artifactPath = path.join(repo, '.playbook', 'runtime-manifests.json');
    fs.mkdirSync(path.dirname(artifactPath), { recursive: true });
    const artifact = {
      schemaVersion: '1.0',
      kind: 'runtime-manifests',
      manifests: [
        {
          subapp_path: 'subapps/proving-ground-app',
          subapp_id: 'proving-ground-app',
          app_identity: { app_id: 'proving-ground-app' },
          runtime_role: 'integration-proving-ground',
          runtime_status: 'integrated',
          signal_groups: ['repo-truth-pack-signals'],
          state_snapshot_types: ['subapp-truth-pack-context-v1'],
          bounded_action_families: ['repo-truth-pack-ingest'],
          receipt_families: ['repo-truth-pack-ingest-receipts'],
          integration_seams: ['repo-truth-pack-ingest-v1'],
          external_truth_contract_ref: 'docs/CONSUMER_INTEGRATION_CONTRACT.md',
          source: {
            path: 'subapps/proving-ground-app/playbook/runtime-manifest.json',
            sha256: 'abc'
          }
        }
      ]
    };
    fs.writeFileSync(artifactPath, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
    const before = fs.readFileSync(artifactPath, 'utf8');

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const exitCode = await runAiContext(repo, { format: 'json', quiet: false });
    expect(exitCode).toBe(ExitCode.Success);

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
    const runtimeManifests = payload.runtimeManifests as Record<string, unknown>;
    expect(runtimeManifests.manifestsCount).toBe(1);
    const manifests = runtimeManifests.manifests as Array<Record<string, unknown>>;
    expect(manifests[0]?.receipt_families).toEqual(['repo-truth-pack-ingest-receipts']);
    expect(manifests[0]?.external_truth_contract_ref).toBe('docs/CONSUMER_INTEGRATION_CONTRACT.md');
    expect(fs.readFileSync(artifactPath, 'utf8')).toBe(before);

    logSpy.mockRestore();
  });

  it('produces deterministic JSON ordering/stability', async () => {
    const repo = createRepo();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const warmupExit = await runAiContext(repo, { format: 'json', quiet: false });
    expect(warmupExit).toBe(ExitCode.Success);
    logSpy.mockClear();

    const firstExit = await runAiContext(repo, { format: 'json', quiet: false });
    const first = String(logSpy.mock.calls[0]?.[0]);

    logSpy.mockClear();
    const secondExit = await runAiContext(repo, { format: 'json', quiet: false });
    const second = String(logSpy.mock.calls[0]?.[0]);

    expect(firstExit).toBe(ExitCode.Success);
    expect(secondExit).toBe(ExitCode.Success);
    expect(second).toBe(first);

    logSpy.mockRestore();
  });

  it('registers the ai-context command', () => {
    const command = listRegisteredCommands().find((entry) => entry.name === 'ai-context');

    expect(command).toBeDefined();
    expect(command?.description).toBe('Print deterministic AI bootstrap context for Playbook-aware agents');
  });
});
