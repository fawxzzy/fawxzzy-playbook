import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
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

type SchemaNode = Record<string, unknown>;

const statusSchema = JSON.parse(
  fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../contracts/src/memory-status.schema.json'), 'utf8')
) as SchemaNode;

const SUPPORTED_KEYWORDS = new Set(['$schema', '$id', 'title', 'description', '$defs', '$ref', 'type', 'additionalProperties', 'required', 'properties', 'const', 'minimum']);

const typeOf = (value: unknown): string => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (Number.isInteger(value)) return 'integer';
  return typeof value;
};

/** Minimal validator for the keywords memory-status.schema.json uses; unknown keywords fail loudly instead of passing silently. */
const schemaErrors = (value: unknown, node: SchemaNode, at = '$'): string[] => {
  const unsupported = Object.keys(node).filter((key) => !SUPPORTED_KEYWORDS.has(key));
  if (unsupported.length > 0) return [`${at}: unsupported schema keywords ${unsupported.join(', ')}`];
  if (typeof node.$ref === 'string') {
    const target = (statusSchema.$defs as Record<string, SchemaNode>)[node.$ref.replace('#/$defs/', '')];
    return target ? schemaErrors(value, target, at) : [`${at}: unresolved ${node.$ref}`];
  }
  if ('const' in node) return value === node.const ? [] : [`${at}: expected ${JSON.stringify(node.const)}`];
  const types = node.type === undefined ? [] : ([] as unknown[]).concat(node.type);
  if (types.length > 0 && !types.includes(typeOf(value))) return [`${at}: expected ${types.join('|')}, got ${typeOf(value)}`];
  if (typeof node.minimum === 'number' && typeof value === 'number' && value < node.minimum) return [`${at}: below minimum`];
  if (typeOf(value) !== 'object') return [];
  const record = value as Record<string, unknown>;
  const properties = (node.properties ?? {}) as Record<string, SchemaNode>;
  const missing = ((node.required ?? []) as string[]).filter((key) => !(key in record)).map((key) => `${at}.${key}: missing`);
  const extra = Object.keys(record).flatMap((key) => {
    if (properties[key]) return schemaErrors(record[key], properties[key], `${at}.${key}`);
    if (node.additionalProperties === false) return [`${at}.${key}: not allowed`];
    return typeof node.additionalProperties === 'object' ? schemaErrors(record[key], node.additionalProperties as SchemaNode, `${at}.${key}`) : [];
  });
  return [...missing, ...extra];
};

describe('memory status', () => {
  it('reports an empty repository without throwing', () => {
    const root = makeReplayRepo();

    expect(buildMemoryStatus(root)).toEqual({
      schemaVersion: '1.0',
      kind: 'playbook-memory-status',
      command: 'memory-status',
      events: { repository: { total: 0, byType: {}, unreadable: 0 }, temporal: 0 },
      noteLessons: { files: 0, lessons: 0, ignored: 0 },
      candidates: { path: '.playbook/memory/candidates.json', present: false, total: 0, open: 0, promoted: 0, byKind: {}, bySource: {} },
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
      open: 1,
      promoted: 0,
      byKind: { failure_mode: 1 },
      bySource: { 'repository-events': 1 }
    });
    expect(status.knowledge).toEqual({ total: 2, byKind: { invariant: 2 }, byStatus: { active: 1, retired: 1 } });
    expect(status.lastReplay).toEqual({ path: '.playbook/memory/replay-candidates.json', at: replayAt });
    expect(schemaErrors(status, statusSchema)).toEqual([]);
  });

  it('counts a candidate a human already promoted as promoted, not open (by candidateId or sourceCandidateIds)', () => {
    const root = makeReplayRepo();
    writeRepoJson(root, '.playbook/memory/candidates.json', {
      candidates: [
        { candidateId: 'c-direct', kind: 'pattern', source: 'notes' },
        { candidateId: 'c-merged', kind: 'pattern', source: 'notes' },
        { candidateId: 'c-open', kind: 'failure_mode', source: 'repository-events' }
      ]
    });
    writeRepoJson(root, '.playbook/memory/knowledge/patterns.json', {
      schemaVersion: '1.0',
      artifact: 'memory-knowledge',
      kind: 'pattern',
      generatedAt: '2026-11-01T00:00:00.000Z',
      entries: [
        { knowledgeId: 'k-1', candidateId: 'c-direct', sourceCandidateIds: ['c-direct', 'c-merged'], kind: 'pattern', status: 'active', promotedAt: '2026-11-01T00:00:00.000Z', supersedes: [], supersededBy: [] }
      ]
    });

    const status = buildMemoryStatus(root);

    expect(status.candidates).toEqual({
      path: '.playbook/memory/candidates.json',
      present: true,
      total: 3,
      open: 1,
      promoted: 2,
      byKind: { failure_mode: 1, pattern: 2 },
      bySource: { notes: 2, 'repository-events': 1 }
    });
    expect(schemaErrors(status, statusSchema)).toEqual([]);
  });

  it('the empty status also conforms to the published memory-status schema, and the checker rejects drift', () => {
    const status = buildMemoryStatus(makeReplayRepo());

    expect(schemaErrors(status, statusSchema)).toEqual([]);
    expect(schemaErrors({ ...status, extra: 1, noteLessons: { files: -1, lessons: 0 } }, statusSchema)).toEqual([
      '$.noteLessons.ignored: missing',
      '$.noteLessons.files: below minimum',
      '$.extra: not allowed'
    ]);
  });
});
