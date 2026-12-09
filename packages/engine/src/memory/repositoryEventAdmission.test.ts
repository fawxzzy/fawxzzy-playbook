import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { queryRepositoryEvents, recordCommandExecution, recordExecutionOutcome } from './index.js';

const makeRepo = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-repository-event-admission-'));

const writeWarmBand = (repoRoot: string): void => {
  const outPath = path.join(repoRoot, '.playbook/memory-pressure.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify({ band: 'warm' }, null, 2)}\n`, 'utf8');
};

describe('repository event admission reads the real outcome field', () => {
  it('keeps a failed execution outcome in the warm band even when earlier outcomes exist', () => {
    const repoRoot = makeRepo();
    writeWarmBand(repoRoot);
    recordExecutionOutcome(repoRoot, { timestamp: '2026-01-01T00:00:00.000Z', lane_id: 'pr-1', outcome: 'success', summary: 'merged' });
    recordExecutionOutcome(repoRoot, { timestamp: '2026-01-02T00:00:00.000Z', lane_id: 'pr-2', outcome: 'failure', summary: 'ci red' });

    const outcomes = queryRepositoryEvents(repoRoot, { event_type: 'execution_outcome' }).map((event) => (event.payload as { outcome: string }).outcome);
    expect(outcomes).toEqual(['success', 'failure']);
  });

  it('keeps a failed command execution in the warm band even when earlier executions exist', () => {
    const repoRoot = makeRepo();
    writeWarmBand(repoRoot);
    const base = { command_name: 'verify', duration_ms: 10, artifacts_read: [], artifacts_written: [] };
    recordCommandExecution(repoRoot, { ...base, timestamp: '2026-01-01T00:00:00.000Z', success_status: 'success' });
    recordCommandExecution(repoRoot, { ...base, timestamp: '2026-01-02T00:00:00.000Z', success_status: 'failure' });

    const statuses = queryRepositoryEvents(repoRoot, { event_type: 'command_execution' }).map((event) => (event.payload as { success_status: string }).success_status);
    expect(statuses).toEqual(['success', 'failure']);
  });

  it('keeps a different successful command execution in the warm band (duplicates are same-content events only)', () => {
    const repoRoot = makeRepo();
    writeWarmBand(repoRoot);
    const base = { duration_ms: 10, artifacts_read: [], artifacts_written: [], success_status: 'success' as const };
    recordCommandExecution(repoRoot, { ...base, command_name: 'verify', timestamp: '2026-01-01T00:00:00.000Z' });
    recordCommandExecution(repoRoot, { ...base, command_name: 'plan', timestamp: '2026-01-02T00:00:00.000Z' });

    const names = queryRepositoryEvents(repoRoot, { event_type: 'command_execution' }).map((event) => (event.payload as { command_name: string }).command_name);
    expect(names.sort()).toEqual(['plan', 'verify']);
  });

  it('still dedupes a repeated successful command execution in the warm band', () => {
    const repoRoot = makeRepo();
    writeWarmBand(repoRoot);
    const base = { command_name: 'verify', duration_ms: 10, artifacts_read: [], artifacts_written: [], success_status: 'success' as const };
    recordCommandExecution(repoRoot, { ...base, timestamp: '2026-01-01T00:00:00.000Z' });
    recordCommandExecution(repoRoot, { ...base, timestamp: '2026-01-02T00:00:00.000Z' });

    expect(queryRepositoryEvents(repoRoot, { event_type: 'command_execution' })).toHaveLength(1);
  });
});
