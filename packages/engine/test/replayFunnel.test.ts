import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { replayMemoryToCandidates } from '../src/memory/replay.js';
import { makeReplayRepo, writeRepoFile, writeTemporalStore } from './__fixtures__/replayFunnel.fixture.js';

const SOURCE_IDS = ['note-lessons', 'temporal-events', 'repository-events', 'knowledge-promotions', 'learn-draft'];

describe('replay funnel: temporal source, gate and reporting', () => {
  it('reports every source, even in an empty repo, instead of throwing', () => {
    const root = makeReplayRepo();

    const replay = replayMemoryToCandidates(root);

    expect(Object.keys(replay.sources).sort()).toEqual([...SOURCE_IDS].sort());
    expect(replay.sources['temporal-events']).toMatchObject({ status: 'missing', filesRead: 0, unitsFound: 0, skipped: [] });
    expect(replay.totalEvents).toBe(0);
    expect(replay.candidates).toEqual([]);
  });

  it('keeps a single temporal event below the recurrence gate and counts it', () => {
    const root = makeReplayRepo();
    writeTemporalStore(root, [{ id: 'evt-1', fingerprint: 'fp-a' }]);

    const replay = replayMemoryToCandidates(root);

    expect(replay.candidates).toEqual([]);
    expect(replay.threshold).toMatchObject({ minRecurrence: 2, maxCandidates: 50, belowThresholdClusters: 1, belowThresholdUnits: 1, overCapClusters: 0 });
    expect(replay.sources['temporal-events']).toMatchObject({ status: 'read', filesRead: 2, unitsFound: 1 });
  });

  it('turns two temporal events with one fingerprint into one candidate tagged with its source', () => {
    const root = makeReplayRepo();
    writeTemporalStore(root, [
      { id: 'evt-1', fingerprint: 'fp-a', createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'evt-2', fingerprint: 'fp-a', createdAt: '2026-01-02T00:00:00.000Z' }
    ]);

    const [candidate] = replayMemoryToCandidates(root).candidates;

    expect(candidate).toMatchObject({
      source: 'temporal-events',
      sources: ['temporal-events'],
      fingerprint: 'fp-a',
      eventCount: 2,
      lastSeenAt: '2026-01-02T00:00:00.000Z',
      provenance: [
        { eventId: 'evt-1', sourcePath: '.playbook/memory/events/evt-1.json', fingerprint: 'fp-a', runId: null },
        { eventId: 'evt-2', sourcePath: '.playbook/memory/events/evt-2.json', fingerprint: 'fp-a', runId: null }
      ]
    });
  });

  it('skips and reports a temporal event file that the index lists but is missing', () => {
    const root = makeReplayRepo();
    writeTemporalStore(root, [
      { id: 'evt-1', fingerprint: 'fp-a' },
      { id: 'evt-2', fingerprint: 'fp-a' },
      { id: 'evt-gone', fingerprint: 'fp-a', writeFile: false }
    ]);

    const replay = replayMemoryToCandidates(root);

    expect(replay.sources['temporal-events']).toMatchObject({
      status: 'partial',
      unitsFound: 2,
      skipped: [{ path: '.playbook/memory/events/evt-gone.json', reason: 'listed in the memory index but the event file is missing' }]
    });
    expect(replay.candidates.map((candidate) => candidate.eventCount)).toEqual([2]);
  });

  it('reports an unparseable memory index as unreadable instead of throwing', () => {
    const root = makeReplayRepo();
    writeRepoFile(root, '.playbook/memory/index.json', '{ not json');

    const replay = replayMemoryToCandidates(root);

    expect(replay.sources['temporal-events'].status).toBe('unreadable');
    expect(replay.sources['temporal-events'].skipped).toEqual([{ path: '.playbook/memory/index.json', reason: expect.stringMatching(/^invalid JSON: /) }]);
  });

  it('is idempotent: a rerun writes byte-identical artifacts with the same candidate ids', () => {
    const root = makeReplayRepo();
    writeTemporalStore(root, [
      { id: 'evt-1', fingerprint: 'fp-a' },
      { id: 'evt-2', fingerprint: 'fp-a' },
      { id: 'evt-3', fingerprint: 'fp-b' },
      { id: 'evt-4', fingerprint: 'fp-b' }
    ]);

    const first = replayMemoryToCandidates(root);
    const firstBytes = fs.readFileSync(path.join(root, '.playbook/memory/replay-candidates.json'), 'utf8');
    const second = replayMemoryToCandidates(root);
    const secondBytes = fs.readFileSync(path.join(root, '.playbook/memory/replay-candidates.json'), 'utf8');

    expect(second.candidates.map((candidate) => candidate.candidateId)).toEqual(first.candidates.map((candidate) => candidate.candidateId));
    expect(secondBytes).toBe(firstBytes);
    expect(fs.readFileSync(path.join(root, '.playbook/memory/candidates.json'), 'utf8')).toBe(secondBytes);
    expect(second.candidates.every((candidate) => candidate.supersession.evolutionOrdinal === 1)).toBe(true);
  });
});
