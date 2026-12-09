import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { lookupMemoryCandidateKnowledge } from '../src/memory/inspection.js';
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

  it.each(['proposed', 'promoted'] as const)(
    'queues an improve item labelled %s with repeated evidence as a candidate proposal, never as promoted knowledge',
    (stage) => {
      const root = makeReplayRepo();
      writeKnowledgeCandidates(root, [{ id: 'improvement_routing_docs_route', stage, evidence: ['run-a', 'run-b', 'run-c'], family: 'routing' }]);

      const replay = replayMemoryToCandidates(root);

      expect(replay.candidates).toHaveLength(1);
      const [candidate] = replay.candidates;
      expect(candidate.title).toBe('Knowledge proposed by improve: docs route');
      expect(candidate.summary).toContain('needs a human "playbook memory promote"');
      expect(candidate.summary).not.toMatch(/labelled promoted/);
      expect(lookupMemoryCandidateKnowledge(root, { includeStale: true }).map((entry) => entry.candidateId)).toEqual([candidate.candidateId]);
      expect(fs.existsSync(path.join(root, '.playbook', 'memory', 'knowledge'))).toBe(false);
    }
  );

  // Recurrence counts distinct source events. It used to count every evidence ref, so one event plus the run improve
  // derives from it (or a router item's synthetic refs) passed the recurrence >= 2 gate on a single observation.
  it('leaves a proposal citing one event and its run below the gate', () => {
    const root = makeReplayRepo();
    writeKnowledgeCandidates(root, [{ id: 'improvement_routing_docs_route', stage: 'proposed', evidence: ['evt-1'], runs: ['run-1'], family: 'routing' }]);

    const replay = replayMemoryToCandidates(root);

    expect(replay.sources['knowledge-promotions']).toMatchObject({ unitsFound: 1 });
    expect(replay.candidates).toEqual([]);
    expect(replay.threshold).toMatchObject({ belowThresholdClusters: 1, belowThresholdUnits: 1 });
  });

  it('does not count non-event refs or related runs as recurrences', () => {
    const root = makeReplayRepo();
    writeKnowledgeCandidates(root, [
      {
        id: 'router_docs_route',
        stage: 'proposed',
        sourceEvidence: ['router:docs_route', 'docs_route:evidence:1', 'docs_route:evidence:2'],
        runs: ['run-1', 'run-2'],
        family: 'routing'
      }
    ]);

    const replay = replayMemoryToCandidates(root);

    expect(replay.sources['knowledge-promotions']).toMatchObject({ unitsFound: 1 });
    expect(replay.candidates).toEqual([]);
  });

  it('counts each distinct source event of a proposal once', () => {
    const root = makeReplayRepo();
    writeKnowledgeCandidates(root, [
      { id: 'improvement_routing_docs_route', stage: 'proposed', evidence: ['evt-1', 'evt-2'], runs: ['run-1'], family: 'routing' }
    ]);

    const replay = replayMemoryToCandidates(root);

    expect(replay.sources['knowledge-promotions']).toMatchObject({ unitsFound: 2 });
    expect(replay.candidates).toHaveLength(1);
    expect(replay.candidates[0].eventCount).toBe(2);
  });

  it('keeps a compacted improve item as evidence only below the gate', () => {
    const root = makeReplayRepo();
    writeKnowledgeCandidates(root, [{ id: 'improvement_routing_docs_route', stage: 'compacted', evidence: ['run-a', 'run-b', 'run-c'] }]);

    const replay = replayMemoryToCandidates(root);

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
