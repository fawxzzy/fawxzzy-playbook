import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MEMORY_CANDIDATES_RELATIVE_PATH, REPLAY_CANDIDATES_RELATIVE_PATH, replayMemoryToCandidates } from '../src/memory/replay.js';
import { CONSOLIDATION_CANDIDATES_RELATIVE_PATH, consolidateReplayCandidates } from '../src/consolidation/candidates.js';
import { blockedLane, executionOutcome, makeReplayRepo, writeRepoJson, writeRepositoryEvent } from './__fixtures__/replayFunnel.fixture.js';

const writeBand = (root: string, band: string): void => writeRepoJson(root, '.playbook/memory-pressure.json', { band });

describe('memory replay: cause-less outcomes', () => {
  it('excludes a recurring outcome cluster that carries no cause and reports the excluded count', () => {
    const root = makeReplayRepo();
    writeRepositoryEvent(root, executionOutcome('evt-out-1', 'pr-1', 'partial', 'merged #1; first-sha-red=none'));
    writeRepositoryEvent(root, executionOutcome('evt-out-2', 'pr-2', 'partial', 'merged #2; first-sha-red=none'));
    writeRepositoryEvent(root, blockedLane('evt-lane-1', 'pr-3', 'first-sha-red-test-failure'));
    writeRepositoryEvent(root, blockedLane('evt-lane-2', 'pr-4', 'first-sha-red-test-failure'));

    const replay = replayMemoryToCandidates(root);

    expect(replay.candidates.map((candidate) => candidate.failureShape)).toEqual(['first-sha-red-test-failure']);
    expect(replay.threshold).toMatchObject({ excludedCauselessClusters: 1, excludedCauselessUnits: 2, belowThresholdClusters: 0 });
  });
});

describe('memory replay: admission decision is acted on', () => {
  it('writes the queue in the normal band and records the admission', () => {
    const root = makeReplayRepo();
    const replay = replayMemoryToCandidates(root);

    expect(replay.admission).toEqual({ band: 'normal', action: 'admit', reason: 'normal-band-admit', written: true });
    expect(fs.existsSync(path.join(root, MEMORY_CANDIDATES_RELATIVE_PATH))).toBe(true);
    expect(fs.existsSync(path.join(root, REPLAY_CANDIDATES_RELATIVE_PATH))).toBe(true);
  });

  it('skips writing an empty queue in the critical band', () => {
    const root = makeReplayRepo();
    writeBand(root, 'critical');

    const replay = replayMemoryToCandidates(root);

    expect(replay.admission).toMatchObject({ band: 'critical', action: 'skip', written: false });
    expect(fs.existsSync(path.join(root, MEMORY_CANDIDATES_RELATIVE_PATH))).toBe(false);
    expect(fs.existsSync(path.join(root, REPLAY_CANDIDATES_RELATIVE_PATH))).toBe(false);
  });

  it('still writes real candidates in the critical band', () => {
    const root = makeReplayRepo();
    writeBand(root, 'critical');
    writeRepositoryEvent(root, blockedLane('evt-lane-1', 'pr-3', 'first-sha-red-test-failure'));
    writeRepositoryEvent(root, blockedLane('evt-lane-2', 'pr-4', 'first-sha-red-test-failure'));

    const replay = replayMemoryToCandidates(root);

    expect(replay.candidates).toHaveLength(1);
    expect(replay.admission).toMatchObject({ band: 'critical', action: 'admit', written: true });
    expect(fs.existsSync(path.join(root, MEMORY_CANDIDATES_RELATIVE_PATH))).toBe(true);
  });

  it('writes the review-critical consolidation candidates in the critical band too', () => {
    const root = makeReplayRepo();
    writeBand(root, 'critical');
    writeRepositoryEvent(root, blockedLane('evt-lane-1', 'pr-3', 'first-sha-red-test-failure'));
    writeRepositoryEvent(root, blockedLane('evt-lane-2', 'pr-4', 'first-sha-red-test-failure'));
    replayMemoryToCandidates(root);

    const consolidation = consolidateReplayCandidates(root);

    expect(consolidation.candidates).toHaveLength(1);
    expect(fs.existsSync(path.join(root, CONSOLIDATION_CANDIDATES_RELATIVE_PATH))).toBe(true);
  });

  it('dedupes an unchanged empty queue in the warm band and keeps the file as it was', () => {
    const root = makeReplayRepo();
    replayMemoryToCandidates(root);
    const before = fs.readFileSync(path.join(root, MEMORY_CANDIDATES_RELATIVE_PATH), 'utf8');
    writeBand(root, 'warm');

    const replay = replayMemoryToCandidates(root);

    expect(replay.admission).toMatchObject({ band: 'warm', action: 'dedupe', written: false });
    expect(fs.readFileSync(path.join(root, MEMORY_CANDIDATES_RELATIVE_PATH), 'utf8')).toBe(before);
  });
});
