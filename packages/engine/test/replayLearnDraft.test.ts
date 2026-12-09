import { describe, expect, it } from 'vitest';
import { replayMemoryToCandidates } from '../src/memory/replay.js';
import { makeReplayRepo, writeLearnDraft, writeRepoFile } from './__fixtures__/replayFunnel.fixture.js';

describe('replay funnel: learn draft source', () => {
  it('reads a plain learn draft and counts its single-run themes below the gate', () => {
    const root = makeReplayRepo();
    writeLearnDraft(root, ['documentation', 'engine-behavior']);

    const replay = replayMemoryToCandidates(root);

    expect(replay.sources['learn-draft']).toEqual({
      paths: ['.playbook/knowledge/candidates.json'],
      status: 'read',
      filesRead: 1,
      unitsFound: 2,
      unitsIgnored: 0,
      skipped: []
    });
    expect(replay.candidates).toEqual([]);
    expect(replay.threshold).toMatchObject({ belowThresholdClusters: 2, belowThresholdUnits: 2 });
  });

  it('unwraps the playbook artifact envelope', () => {
    const root = makeReplayRepo();
    writeLearnDraft(root, ['cli-surface'], { envelope: true });

    const replay = replayMemoryToCandidates(root);

    expect(replay.sources['learn-draft']).toMatchObject({ status: 'read', unitsFound: 1 });
  });

  it('reports a learn draft without a candidates list instead of treating it as nothing to learn', () => {
    const root = makeReplayRepo();
    writeRepoFile(root, '.playbook/knowledge/candidates.json', JSON.stringify({ schemaVersion: '1.0', command: 'something-else' }));

    const replay = replayMemoryToCandidates(root);

    expect(replay.sources['learn-draft']).toMatchObject({
      status: 'unreadable',
      filesRead: 0,
      skipped: [{ path: '.playbook/knowledge/candidates.json', reason: 'not a learn draft: no candidates array' }]
    });
  });
});
