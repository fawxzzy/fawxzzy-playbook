import { describe, expect, it } from 'vitest';
import { replayMemoryToCandidates } from '../src/memory/replay.js';
import {
  blockedLane,
  executionOutcome,
  makeReplayRepo,
  writeRepoFile,
  writeRepositoryEvent,
  writeRepositoryOnlyIndex,
  writeTemporalStore
} from './__fixtures__/replayFunnel.fixture.js';

describe('replay funnel: repository events source', () => {
  it('turns a store with only repository events into a failure-mode candidate', () => {
    const root = makeReplayRepo();
    writeRepositoryOnlyIndex(root, 3);
    writeRepositoryEvent(root, blockedLane('evt-lane-1', 'pr-1', 'first-sha-red-test-failure', '2026-11-01T00:00:00Z'));
    writeRepositoryEvent(root, blockedLane('evt-lane-2', 'pr-22', 'first-sha-red-test-failure-in-docs-only-pr', '2026-11-03T00:00:00Z'));
    writeRepositoryEvent(root, executionOutcome('evt-ok-1', 'pr-1', 'success', 'merged #1; first-sha-red=none'));

    const replay = replayMemoryToCandidates(root);

    expect(replay.sources['repository-events']).toMatchObject({ status: 'read', filesRead: 3, unitsFound: 2, unitsIgnored: 1, skipped: [] });
    expect(replay.totalEvents).toBe(3);
    expect(replay.candidates).toHaveLength(1);
    expect(replay.candidates[0]).toMatchObject({
      kind: 'failure_mode',
      source: 'repository-events',
      sources: ['repository-events'],
      title: 'lane_transition blocked: first-sha-red-test-failure',
      module: 'pr-#',
      ruleId: 'repository-event.lane_transition',
      failureShape: 'first-sha-red-test-failure',
      eventCount: 2,
      lastSeenAt: '2026-11-03T00:00:00.000Z',
      provenance: [
        { eventId: 'evt-lane-1', sourcePath: '.playbook/memory/events/evt-lane-1.json', runId: 'run-pr-1' },
        { eventId: 'evt-lane-2', sourcePath: '.playbook/memory/events/evt-lane-2.json', runId: 'run-pr-22' }
      ]
    });
    expect(replay.candidates[0].summary).toBe('2 non-success lane_transition events with cause first-sha-red-test-failure across 2 subjects (latest 2026-11-03T00:00:00.000Z).');
    expect(replay.candidates[0].provenance[0].fingerprint).toBe(replay.candidates[0].fingerprint);
  });

  it('fingerprints execution outcomes by the failed first-sha checks regardless of their order', () => {
    const root = makeReplayRepo();
    writeRepositoryEvent(root, executionOutcome('evt-out-1', 'pr-3', 'partial', 'merged #3; modules=src:2,tests:1; first-sha-red=TypeScript, contracts, and build|Unit tests'));
    writeRepositoryEvent(root, executionOutcome('evt-out-2', 'pr-4', 'failure', 'merged #4; modules=docs:1; first-sha-red=Unit tests|TypeScript, contracts, and build'));
    writeRepositoryEvent(root, executionOutcome('evt-out-3', 'pr-5', 'partial', 'merged #5; first-sha-red=none'));

    const replay = replayMemoryToCandidates(root);

    expect(replay.candidates.map((candidate) => [candidate.failureShape, candidate.eventCount])).toEqual([
      ['first-sha-red:typescript-contracts-and-build+unit-tests', 2]
    ]);
    expect(replay.candidates[0].salienceFactors.crossModuleSpread).toBe(3);
    expect(replay.threshold).toMatchObject({ belowThresholdClusters: 1, belowThresholdUnits: 1 });
  });

  it('keeps failed command executions per command and ignores successful ones', () => {
    const root = makeReplayRepo();
    const command = (id: string, name: string, status: string) => ({
      id,
      eventType: 'command_execution' as const,
      payload: { command_name: name, success_status: status, duration_ms: 5, artifacts_read: [], artifacts_written: [] }
    });
    writeRepositoryEvent(root, command('evt-cmd-1', 'verify', 'failure'));
    writeRepositoryEvent(root, command('evt-cmd-2', 'verify', 'failure'));
    writeRepositoryEvent(root, command('evt-cmd-3', 'plan', 'failure'));
    writeRepositoryEvent(root, command('evt-cmd-4', 'verify', 'success'));

    const replay = replayMemoryToCandidates(root);

    expect(replay.sources['repository-events']).toMatchObject({ unitsFound: 3, unitsIgnored: 1 });
    expect(replay.candidates.map((candidate) => [candidate.module, candidate.failureShape, candidate.eventCount])).toEqual([['verify', 'status:failure', 2]]);
  });

  it('skips and reports an unreadable event file, and leaves temporal events to the temporal source', () => {
    const root = makeReplayRepo();
    writeTemporalStore(root, [{ id: 'evt-temporal-1', fingerprint: 'fp-a' }]);
    writeRepositoryEvent(root, blockedLane('evt-lane-1', 'pr-1', 'multiple-fixup-commits'));
    writeRepoFile(root, '.playbook/memory/events/evt-broken.json', '{ broken');
    writeRepoFile(root, '.playbook/memory/events/runtime/evt_runtime.json', '{}');

    const replay = replayMemoryToCandidates(root);

    expect(replay.sources['repository-events']).toMatchObject({
      status: 'partial',
      filesRead: 1,
      unitsFound: 1,
      unitsIgnored: 0,
      skipped: [{ path: '.playbook/memory/events/evt-broken.json', reason: expect.stringMatching(/^invalid JSON: /) }]
    });
    expect(replay.sources['temporal-events'].unitsFound).toBe(1);
    expect(replay.candidates).toEqual([]);
  });
});
