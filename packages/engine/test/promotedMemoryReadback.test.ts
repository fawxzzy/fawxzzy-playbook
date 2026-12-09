import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { describePromotedMemoryReadback, formatPromotedMemoryReadback } from '../src/index.js';

const createRepo = (name: string): string => fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));

const knowledgeEntry = (knowledgeId: string, kind: string, status: 'active' | 'superseded' | 'retired', supersededBy: string[] = []) => ({
  knowledgeId,
  candidateId: `cand-${knowledgeId}`,
  sourceCandidateIds: [`cand-${knowledgeId}`],
  sourceEventFingerprints: ['fp-1'],
  kind,
  title: `Title ${knowledgeId}`,
  summary: 'summary',
  fingerprint: `fp-${knowledgeId}`,
  module: 'workouts',
  ruleId: 'PB001',
  failureShape: 'missing-tests',
  promotedAt: '2026-01-02T00:00:00.000Z',
  provenance: [{ eventId: 'evt-1', sourcePath: 'events/evt-1.json', fingerprint: 'fp-1', runId: null }],
  status,
  supersedes: [],
  supersededBy
});

const writeKnowledge = (repo: string, fileName: string, kind: string, entries: unknown[]): void => {
  const filePath = path.join(repo, '.playbook', 'memory', 'knowledge', fileName);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(
    filePath,
    `${JSON.stringify({ schemaVersion: '1.0', artifact: 'memory-knowledge', kind, generatedAt: '2026-01-02T00:00:00.000Z', entries }, null, 2)}\n`
  );
};

describe('promoted memory read-back', () => {
  it('reports the store as unavailable with a reason when no knowledge artifact exists', () => {
    const repo = createRepo('playbook-readback-missing');

    const readback = describePromotedMemoryReadback(repo);

    expect(readback).toEqual({
      requested: true,
      available: false,
      store: '.playbook/memory/knowledge',
      promotedEntries: 0,
      byKind: { decision: 0, pattern: 0, failure_mode: 0, invariant: 0 },
      reason:
        'No promoted memory store at .playbook/memory/knowledge. Promote reviewed knowledge with `playbook memory promote <candidate-id>` or `playbook patterns promote --id <id> --decision approve`.'
    });
    expect(formatPromotedMemoryReadback(readback)).toBe(`Promoted memory: unavailable. ${readback.reason}`);
  });

  it('reports the store as unavailable when every entry is superseded', () => {
    const repo = createRepo('playbook-readback-empty');
    writeKnowledge(repo, 'patterns.json', 'pattern', [knowledgeEntry('pattern-old', 'pattern', 'superseded', ['pattern-new'])]);

    const readback = describePromotedMemoryReadback(repo);

    expect(readback.available).toBe(false);
    expect(readback.promotedEntries).toBe(0);
    expect(readback.reason).toBe(
      'Promoted memory store at .playbook/memory/knowledge has no active entries. Promote reviewed knowledge with `playbook memory promote <candidate-id>` or `playbook patterns promote --id <id> --decision approve`.'
    );
  });

  it('counts active promoted entries by kind', () => {
    const repo = createRepo('playbook-readback-counts');
    writeKnowledge(repo, 'patterns.json', 'pattern', [
      knowledgeEntry('pattern-a', 'pattern', 'active'),
      knowledgeEntry('pattern-b', 'pattern', 'superseded', ['pattern-a'])
    ]);
    writeKnowledge(repo, 'decisions.json', 'decision', [knowledgeEntry('decision-a', 'decision', 'active')]);
    writeKnowledge(repo, 'invariants.json', 'invariant', [knowledgeEntry('invariant-a', 'invariant', 'retired')]);

    const readback = describePromotedMemoryReadback(repo);

    expect(readback).toEqual({
      requested: true,
      available: true,
      store: '.playbook/memory/knowledge',
      promotedEntries: 2,
      byKind: { decision: 1, pattern: 1, failure_mode: 0, invariant: 0 },
      reason: null
    });
    expect(formatPromotedMemoryReadback(readback)).toBe(
      'Promoted memory: 2 active entries from .playbook/memory/knowledge (decision 1, pattern 1, failure_mode 0, invariant 0).'
    );
  });

  it('reports an unreadable knowledge artifact as unavailable instead of throwing', () => {
    const repo = createRepo('playbook-readback-corrupt');
    const filePath = path.join(repo, '.playbook', 'memory', 'knowledge', 'patterns.json');
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, '{ broken');

    const readback = describePromotedMemoryReadback(repo);

    expect(readback.available).toBe(false);
    expect(readback.promotedEntries).toBe(0);
    expect(readback.reason).toBe('Promoted memory store at .playbook/memory/knowledge is unreadable: invalid JSON in .playbook/memory/knowledge/patterns.json.');
  });
});
