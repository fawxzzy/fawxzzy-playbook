import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const makeReplayRepo = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-replay-funnel-'));

export const writeRepoFile = (root: string, relativePath: string, content: string): void => {
  const filePath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
};

export const writeRepoJson = (root: string, relativePath: string, payload: unknown): void =>
  writeRepoFile(root, relativePath, `${JSON.stringify(payload, null, 2)}\n`);

export const readRepoJson = <T>(root: string, relativePath: string): T => JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8')) as T;

export type TemporalEventSpec = {
  id: string;
  fingerprint: string;
  createdAt?: string;
  modules?: string[];
  ruleIds?: string[];
  status?: 'success' | 'failure';
  writeFile?: boolean;
};

/** Writes a temporal memory index plus one event file per spec (unless `writeFile: false`). */
export const writeTemporalStore = (root: string, events: TemporalEventSpec[]): void => {
  writeRepoJson(root, '.playbook/memory/index.json', {
    schemaVersion: '1.0',
    kind: 'playbook-temporal-memory-index',
    generatedAt: '2026-01-01T00:00:00.000Z',
    events: events.map((event) => ({
      eventId: event.id,
      relativePath: `.playbook/memory/events/${event.id}.json`,
      scope: { modules: event.modules ?? ['packages/engine'], ruleIds: event.ruleIds ?? ['PB-1'] },
      fingerprint: event.fingerprint,
      createdAt: event.createdAt ?? '2026-01-01T00:00:00.000Z',
      memoryKind: 'verify_run'
    }))
  });
  for (const event of events) {
    if (event.writeFile === false) continue;
    writeRepoJson(root, `.playbook/memory/events/${event.id}.json`, {
      schemaVersion: '1.0',
      kind: 'verify_run',
      eventId: event.id,
      eventInstanceId: event.id,
      eventFingerprint: event.fingerprint,
      createdAt: event.createdAt ?? '2026-01-01T00:00:00.000Z',
      repoRevision: 'rev-1',
      scope: { modules: event.modules ?? ['packages/engine'], ruleIds: event.ruleIds ?? ['PB-1'] },
      sources: [{ type: 'command', reference: 'verify' }],
      riskSummary: { level: 'medium', signals: [] },
      outcome: { status: event.status ?? 'failure', summary: 'verify failed' },
      salienceInputs: {}
    });
  }
};
