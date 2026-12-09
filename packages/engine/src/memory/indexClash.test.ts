import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { captureMemoryEvent, queryRepositoryEvents, recordLaneTransition } from './index.js';
import { replayMemoryToCandidates } from './replay.js';

const makeRepo = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-memory-index-clash-'));

const readIndex = (repoRoot: string): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(path.join(repoRoot, '.playbook', 'memory', 'index.json'), 'utf8')) as Record<string, unknown>;

const captureVerifyFailure = (repoRoot: string) =>
  captureMemoryEvent(repoRoot, {
    kind: 'verify_run',
    scope: { modules: ['packages/engine'], ruleIds: ['rule.alpha'] },
    sources: [{ type: 'artifact', reference: '.playbook/findings.json' }],
    riskSummary: { level: 'medium', signals: ['verify-failure'] },
    outcome: { status: 'failure', summary: 'verify failed' },
    salienceInputs: { recurrenceCount: 2 },
    repoRevision: 'rev-a'
  });

const recordBlockedLane = (repoRoot: string) =>
  recordLaneTransition(repoRoot, {
    timestamp: '2026-01-01T00:00:00.000Z',
    run_id: 'run-1',
    lane_id: 'pr-1',
    from_state: 'in_review',
    to_state: 'blocked',
    reason: 'first-sha-red-test-failure'
  });

describe('shared memory index (temporal + repository writers)', () => {
  it('keeps the temporal events list when a repository event is recorded afterwards', () => {
    const repoRoot = makeRepo();
    const temporal = captureVerifyFailure(repoRoot);
    recordBlockedLane(repoRoot);

    const index = readIndex(repoRoot);
    expect(index.kind).toBe('playbook-temporal-memory-index');
    expect(index.events).toEqual([expect.objectContaining({ eventId: temporal.eventId })]);
    expect(index.byFingerprint).toEqual({ [temporal.eventFingerprint]: [`.playbook/memory/events/${temporal.eventId}.json`] });
    expect(index.total_events).toBe(1);
    expect((index.by_event_type as Record<string, { count: number }>).lane_transition.count).toBe(1);
  });

  it('keeps repository event counts when a temporal event is captured afterwards', () => {
    const repoRoot = makeRepo();
    recordBlockedLane(repoRoot);
    const temporal = captureVerifyFailure(repoRoot);

    const index = readIndex(repoRoot);
    expect(index.events).toEqual([expect.objectContaining({ eventId: temporal.eventId })]);
    expect(index.total_events).toBe(1);
    expect((index.by_event_type as Record<string, { count: number }>).lane_transition).toEqual({
      count: 1,
      latest_timestamp: '2026-01-01T00:00:00.000Z'
    });
  });

  it('replays a repository-shaped index without events[] as zero temporal events instead of throwing', () => {
    const repoRoot = makeRepo();
    recordBlockedLane(repoRoot);
    // The writer now seeds kind/events[] (memory-index contract); an index written by v0.79.0 and earlier has neither.
    expect(readIndex(repoRoot)).toMatchObject({ kind: 'playbook-temporal-memory-index', events: [] });
    const temporalKeys = new Set(['kind', 'events', 'byModule', 'byRule', 'byFingerprint']);
    const legacyShape = Object.fromEntries(Object.entries(readIndex(repoRoot)).filter(([key]) => !temporalKeys.has(key)));
    fs.writeFileSync(path.join(repoRoot, '.playbook', 'memory', 'index.json'), JSON.stringify(legacyShape), 'utf8');

    const replay = replayMemoryToCandidates(repoRoot);
    expect(replay.sources?.['temporal-events'].unitsFound).toBe(0);
    expect(replay.sources?.['repository-events']).toMatchObject({ filesRead: 1, unitsFound: 1 });
    expect(replay.totalEvents).toBe(1);
    expect(replay.replayEvidence?.memoryIndex).toEqual({ path: '.playbook/memory/index.json', eventCount: 0 });
  });

  it('replays a repo with no memory index at all without throwing', () => {
    const repoRoot = makeRepo();
    const replay = replayMemoryToCandidates(repoRoot);
    expect(replay.totalEvents).toBe(0);
    expect(replay.candidates).toEqual([]);
  });

  it('does not return temporal events from the repository event query', () => {
    const repoRoot = makeRepo();
    captureVerifyFailure(repoRoot);
    const lane = recordBlockedLane(repoRoot);

    expect(queryRepositoryEvents(repoRoot).map((event) => event.event_id)).toEqual([lane.event_id]);
  });
});
