import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMemoryEvent } from '@zachariahredfield/playbook-core';
import { writeMemoryRuntimeEvent } from './runtimeEvents.js';

const makeRepo = (): string => {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-runtime-event-admission-'));
  fs.mkdirSync(path.join(repoRoot, '.playbook'), { recursive: true });
  fs.writeFileSync(path.join(repoRoot, '.playbook/memory-pressure.json'), `${JSON.stringify({ band: 'warm' })}\n`, 'utf8');
  return repoRoot;
};

const lowSignalEvent = (canonicalKey: string, occurredAt: number) =>
  createMemoryEvent({
    repoId: 'repo-local',
    eventType: 'verify_run',
    occurredAt,
    summary: `verify ${canonicalKey}`,
    canonicalKey,
    evidence: [],
    salience: { scoreVersion: '1', score: 0.2, reasonCodes: ['test'], scoredAt: occurredAt }
  });

describe('runtime memory event admission counts real duplicates only', () => {
  it('keeps a different low-signal event in the warm band', () => {
    const repoRoot = makeRepo();
    expect(writeMemoryRuntimeEvent(repoRoot, lowSignalEvent('verify|a', 1_000))).toMatch(/\.json$/);
    expect(writeMemoryRuntimeEvent(repoRoot, lowSignalEvent('verify|b', 2_000))).toMatch(/\.json$/);
  });

  it('still dedupes a repeated low-signal event in the warm band', () => {
    const repoRoot = makeRepo();
    expect(writeMemoryRuntimeEvent(repoRoot, lowSignalEvent('verify|a', 1_000))).toMatch(/\.json$/);
    expect(writeMemoryRuntimeEvent(repoRoot, lowSignalEvent('verify|a', 2_000))).toMatch(/\.skipped$/);
  });
});
