import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildMemoryStatus } from '../src/memory/status.js';
import { replayMemoryToCandidates } from '../src/memory/replay.js';
import {
  blockedLane,
  executionOutcome,
  makeReplayRepo,
  writeNote,
  writeRepoFile,
  writeRepoJson,
  writeRepositoryEvent,
  writeTemporalStore
} from './__fixtures__/replayFunnel.fixture.js';

describe('memory status', () => {
  it('reports an empty repository without throwing', () => {
    const root = makeReplayRepo();

    expect(buildMemoryStatus(root)).toEqual({
      schemaVersion: '1.0',
      kind: 'playbook-memory-status',
      events: { repository: { total: 0, byType: {}, unreadable: 0 }, temporal: 0 },
      noteLessons: { files: 0, lessons: 0, ignored: 0 },
      candidates: { path: '.playbook/memory/candidates.json', present: false, total: 0, byKind: {}, bySource: {} },
      knowledge: { total: 0, byKind: {}, byStatus: {} },
      lastReplay: { path: '.playbook/memory/replay-candidates.json', at: null }
    });
  });

  it('counts events by type, note lessons, replay candidates, promoted knowledge and the last replay time', () => {
    const root = makeReplayRepo();
    writeTemporalStore(root, [{ id: 'evt-temporal-1', fingerprint: 'fp-a' }]);
    writeRepositoryEvent(root, blockedLane('evt-lane-1', 'pr-1', 'multiple-fixup-commits'));
    writeRepositoryEvent(root, blockedLane('evt-lane-2', 'pr-2', 'multiple-fixup-commits'));
    writeRepositoryEvent(root, executionOutcome('evt-out-1', 'pr-1', 'success', 'merged #1; first-sha-red=none'));
    writeRepoFile(root, '.playbook/memory/events/evt-broken.json', '{');
    writeNote(root, 'a.md', ['- Rule: Regenerate contract snapshots before pushing a schema change.', '- Rule:']);
    writeRepoJson(root, '.playbook/memory/knowledge/invariants.json', {
      schemaVersion: '1.0',
      artifact: 'memory-knowledge',
      kind: 'invariant',
      generatedAt: '2026-11-01T00:00:00.000Z',
      entries: [
        { knowledgeId: 'k-1', candidateId: 'c-1', kind: 'invariant', status: 'active', promotedAt: '2026-11-01T00:00:00.000Z', supersedes: [], supersededBy: [] },
        { knowledgeId: 'k-2', candidateId: 'c-2', kind: 'invariant', status: 'retired', promotedAt: '2026-11-01T00:00:00.000Z', supersedes: [], supersededBy: [] }
      ]
    });
    replayMemoryToCandidates(root);
    const replayAt = fs.statSync(path.join(root, '.playbook/memory/replay-candidates.json')).mtime.toISOString();

    const status = buildMemoryStatus(root);

    expect(status.events).toEqual({ repository: { total: 3, byType: { execution_outcome: 1, lane_transition: 2 }, unreadable: 1 }, temporal: 1 });
    expect(status.noteLessons).toEqual({ files: 1, lessons: 1, ignored: 1 });
    expect(status.candidates).toEqual({
      path: '.playbook/memory/candidates.json',
      present: true,
      total: 1,
      byKind: { failure_mode: 1 },
      bySource: { 'repository-events': 1 }
    });
    expect(status.knowledge).toEqual({ total: 2, byKind: { invariant: 2 }, byStatus: { active: 1, retired: 1 } });
    expect(status.lastReplay).toEqual({ path: '.playbook/memory/replay-candidates.json', at: replayAt });
  });
});
