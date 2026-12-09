import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as engine from '@zachariahredfield/playbook-engine';
import { ExitCode } from '../lib/cliContract.js';
import { runMemory } from './memory.js';

vi.setConfig({ testTimeout: 60_000 });

// Real engine, real filesystem: no engine mocks. The whole collect -> replay -> candidates -> promote loop.

let repoDir: string;
let logSpy: ReturnType<typeof vi.spyOn>;

const writeFile = (relativePath: string, content: string): void => {
  const filePath = path.join(repoDir, relativePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
};

const captureFailedVerify = (): void => {
  engine.captureMemoryEvent(repoDir, {
    kind: 'verify_run',
    sources: [{ type: 'command', reference: 'verify' }],
    scope: { modules: ['packages/engine'], ruleIds: ['PB-RULE-1'] },
    riskSummary: { level: 'high', signals: ['verify-failure'] },
    outcome: { status: 'failure', summary: 'verify failed on PB-RULE-1' },
    salienceInputs: { command: 'verify' }
  });
};

type LoopCandidate = { candidateId: string; source: string } & Record<string, unknown>;
type LoopPayload = {
  sources: Record<string, { status: string }>;
  candidates: LoopCandidate[];
  lastReplay: { at: unknown };
} & Record<string, unknown>;

const candidateFrom = (payload: LoopPayload, source: string): LoopCandidate => {
  const candidate = payload.candidates.find((entry) => entry.source === source);
  if (!candidate) throw new Error(`replay wrote no ${source} candidate: ${JSON.stringify(payload.candidates)}`);
  return candidate;
};

const runJson = async (args: string[]): Promise<{ exitCode: number; payload: LoopPayload }> => {
  logSpy.mockClear();
  const exitCode = await runMemory(repoDir, [...args, '--json'], { format: 'json', quiet: false });
  expect(logSpy).toHaveBeenCalledTimes(1);
  return { exitCode, payload: JSON.parse(String(logSpy.mock.calls[0]?.[0])) };
};

beforeEach(() => {
  repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-memory-loop-'));
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  logSpy.mockRestore();
  fs.rmSync(repoDir, { recursive: true, force: true });
});

describe('memory loop end to end', () => {
  it('replays verify events and a rule restated in two notes, lists them, and promotes the rule into knowledge', async () => {
    captureFailedVerify();
    captureFailedVerify();
    writeFile('docs/playbook-notes/2026-11-01-alpha.md', '# Alpha\n\n- Rule: Regenerate contract snapshots before pushing a schema change.\n');
    writeFile('docs/playbook-notes/2026-11-02-beta.md', '# Beta\n- Rule: Always regenerate contract snapshots before pushing any schema change.\n');

    const replay = await runJson(['replay']);
    expect(replay.exitCode).toBe(ExitCode.Success);
    expect(replay.payload.sources['temporal-events']).toMatchObject({ status: 'read', unitsFound: 2 });
    expect(replay.payload.sources['note-lessons']).toMatchObject({ status: 'read', filesRead: 2, unitsFound: 2 });
    const rule = candidateFrom(replay.payload, 'note-lessons');
    const verify = candidateFrom(replay.payload, 'temporal-events');
    expect(rule).toMatchObject({ kind: 'invariant', title: 'Rule: Regenerate contract snapshots before pushing a schema change.', eventCount: 2 });
    expect(verify).toMatchObject({ module: 'packages/engine', ruleId: 'PB-RULE-1', eventCount: 2 });
    expect(fs.existsSync(path.join(repoDir, '.playbook/memory/replay-candidates.json'))).toBe(true);

    const listed = await runJson(['candidates']);
    expect(listed.exitCode).toBe(ExitCode.Success);
    expect(listed.payload.candidates.map((candidate) => candidate.candidateId).sort()).toEqual([rule.candidateId, verify.candidateId].sort());

    const promoted = await runJson(['promote', rule.candidateId]);
    expect(promoted.exitCode).toBe(ExitCode.Success);
    const knowledge = JSON.parse(fs.readFileSync(path.join(repoDir, '.playbook/memory/knowledge/invariants.json'), 'utf8'));
    expect(knowledge.entries).toHaveLength(1);
    expect(knowledge.entries[0]).toMatchObject({
      candidateId: rule.candidateId,
      kind: 'invariant',
      title: 'Rule: Regenerate contract snapshots before pushing a schema change.',
      module: 'docs/playbook-notes',
      ruleId: 'playbook-notes.rule',
      status: 'active'
    });
    expect(knowledge.entries[0].provenance.map((entry: { eventId: string }) => entry.eventId)).toEqual([
      'note:docs/playbook-notes/2026-11-01-alpha.md#L3',
      'note:docs/playbook-notes/2026-11-02-beta.md#L2'
    ]);

    const status = await runJson(['status']);
    expect(status.payload).toMatchObject({
      command: 'memory-status',
      events: { temporal: 2 },
      noteLessons: { files: 2, lessons: 2 },
      candidates: { present: true, total: 2 },
      knowledge: { total: 1, byKind: { invariant: 1 } }
    });
    expect(status.payload.lastReplay.at).toEqual(expect.any(String));
  });

  it('replay on an empty repository succeeds and reports every source as missing', async () => {
    const replay = await runJson(['replay']);

    expect(replay.exitCode).toBe(ExitCode.Success);
    expect(replay.payload.candidates).toEqual([]);
    expect(Object.values(replay.payload.sources).map((report) => report.status)).toEqual(['missing', 'missing', 'missing', 'missing', 'missing']);
  });
});
