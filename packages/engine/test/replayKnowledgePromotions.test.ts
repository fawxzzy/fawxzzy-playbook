import { describe, expect, it } from 'vitest';
import { replayMemoryToCandidates } from '../src/memory/replay.js';
import {
  blockedLane,
  makeReplayRepo,
  writeKnowledgeCandidates,
  writeKnowledgePromotions,
  writeRepoFile,
  writeRepositoryEvent
} from './__fixtures__/replayFunnel.fixture.js';

const PROMOTED_ID = 'improvement_orchestration_blocked_first_sha_red_test_failure';

describe('replay funnel: knowledge promotions source', () => {
  it('joins a promoted item to the repository events it cites and reads both promotion files once per id', () => {
    const root = makeReplayRepo();
    writeRepositoryEvent(root, blockedLane('evt-lane-1', 'pr-1', 'first-sha-red-test-failure'));
    writeKnowledgeCandidates(root, [
      { id: PROMOTED_ID, stage: 'promoted', evidence: ['evt-lane-1'] },
      { id: 'improvement_orchestration_still_a_candidate', stage: 'candidate', evidence: ['evt-lane-1'] }
    ]);
    writeKnowledgePromotions(root, [[PROMOTED_ID, 'promoted']]);

    const replay = replayMemoryToCandidates(root);

    expect(replay.sources['knowledge-promotions']).toMatchObject({
      paths: ['.playbook/knowledge-candidates.json', '.playbook/knowledge-promotions.json'],
      status: 'read',
      filesRead: 2,
      unitsFound: 1,
      unitsIgnored: 1,
      skipped: []
    });
    expect(replay.candidates).toHaveLength(1);
    expect(replay.candidates[0]).toMatchObject({
      kind: 'failure_mode',
      source: 'repository-events',
      sources: ['repository-events', 'knowledge-promotions'],
      eventCount: 2,
      provenance: [
        { eventId: 'evt-lane-1', sourcePath: '.playbook/memory/events/evt-lane-1.json' },
        { eventId: `knowledge-candidate:${PROMOTED_ID}`, sourcePath: '.playbook/knowledge-candidates.json', runId: null }
      ]
    });
    expect(replay.candidates[0].summary).toContain('Joined sources: repository-events (1), knowledge-promotions (1).');
  });

  it('leaves an unlinked promoted item below the gate and reports an unreadable promotions file', () => {
    const root = makeReplayRepo();
    writeKnowledgeCandidates(root, [{ id: 'improvement_docs_compacted_alone', stage: 'compacted' }]);
    writeRepoFile(root, '.playbook/knowledge-promotions.json', 'not json');

    const replay = replayMemoryToCandidates(root);

    expect(replay.sources['knowledge-promotions']).toMatchObject({
      status: 'partial',
      filesRead: 1,
      unitsFound: 1,
      skipped: [{ path: '.playbook/knowledge-promotions.json', reason: expect.stringMatching(/^invalid JSON: /) }]
    });
    expect(replay.candidates).toEqual([]);
    expect(replay.threshold).toMatchObject({ belowThresholdClusters: 1, belowThresholdUnits: 1 });
  });

  it('takes promoted ids from the transitions file when the candidates file is absent', () => {
    const root = makeReplayRepo();
    writeKnowledgePromotions(root, [
      ['improvement_docs_one', 'promoted'],
      ['improvement_docs_two', 'compacted'],
      ['improvement_docs_three', 'candidate']
    ]);

    const replay = replayMemoryToCandidates(root);

    expect(replay.sources['knowledge-promotions']).toMatchObject({ status: 'read', filesRead: 1, unitsFound: 2, unitsIgnored: 1 });
  });
});
