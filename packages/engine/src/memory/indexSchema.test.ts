import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { captureMemoryEvent, recordLaneTransition } from './index.js';

const schemaPath = path.resolve(import.meta.dirname, '../../../contracts/src/memory-index.schema.json');
const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8')) as {
  required: string[];
  additionalProperties: boolean;
  properties: Record<string, { const?: unknown; type?: string }>;
};

const makeRepo = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-memory-index-schema-'));
const readIndex = (repoRoot: string): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(path.join(repoRoot, '.playbook', 'memory', 'index.json'), 'utf8')) as Record<string, unknown>;

/** Top-level shape check against the published memory-index contract (required keys, no unknown keys, consts). */
const topLevelErrors = (index: Record<string, unknown>): string[] => [
  ...schema.required.filter((key) => !(key in index)).map((key) => `missing ${key}`),
  ...(schema.additionalProperties === false ? Object.keys(index).filter((key) => !(key in schema.properties)).map((key) => `unknown ${key}`) : []),
  ...Object.entries(schema.properties)
    .filter(([key, property]) => key in index && 'const' in property && index[key] !== property.const)
    .map(([key]) => `const ${key}`),
  ...(Array.isArray(index.events) ? [] : ['events is not an array'])
];

describe('memory index matches the memory-index contract', () => {
  it('declares kind and events in the contract', () => {
    expect(schema.required).toEqual(expect.arrayContaining(['kind', 'events']));
    expect(schema.properties.kind.const).toBe('playbook-temporal-memory-index');
  });

  it('writes kind and events when only a repository event was recorded', () => {
    const repoRoot = makeRepo();
    recordLaneTransition(repoRoot, { timestamp: '2026-01-01T00:00:00.000Z', lane_id: 'pr-1', from_state: 'in_review', to_state: 'blocked', reason: 'red' });
    expect(topLevelErrors(readIndex(repoRoot))).toEqual([]);
  });

  it('writes kind and events when a temporal event was captured', () => {
    const repoRoot = makeRepo();
    captureMemoryEvent(repoRoot, {
      kind: 'verify_run',
      scope: { modules: ['packages/engine'], ruleIds: ['rule.alpha'] },
      sources: [{ type: 'artifact', reference: '.playbook/findings.json' }],
      riskSummary: { level: 'medium', signals: ['verify-failure'] },
      outcome: { status: 'failure', summary: 'verify failed' },
      salienceInputs: { recurrenceCount: 2 },
      repoRevision: 'rev-a'
    });
    expect(topLevelErrors(readIndex(repoRoot))).toEqual([]);
  });
});
