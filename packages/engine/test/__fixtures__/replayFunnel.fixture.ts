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

export type RepositoryEventSpec = {
  id: string;
  eventType: 'lane_transition' | 'execution_outcome' | 'command_execution' | 'command_quality' | 'route_decision';
  timestamp?: string;
  runId?: string;
  payload: Record<string, unknown>;
};

/** Writes one repository event file in the shape the real Mazer store uses (payload plus top-level copies). */
export const writeRepositoryEvent = (root: string, event: RepositoryEventSpec): void =>
  writeRepoJson(root, `.playbook/memory/events/${event.id}.json`, {
    schemaVersion: '1.0',
    event_id: event.id,
    event_type: event.eventType,
    timestamp: event.timestamp ?? '2026-11-01T00:00:00Z',
    ...(event.runId ? { run_id: event.runId } : {}),
    subsystem: 'repository_memory',
    subject: String(event.payload.lane_id ?? event.payload.command_name ?? 'subject'),
    related_artifacts: [],
    payload: event.payload,
    ...event.payload
  });

export const blockedLane = (id: string, lane: string, reason: string, timestamp = '2026-11-01T00:00:00Z'): RepositoryEventSpec => ({
  id,
  eventType: 'lane_transition',
  timestamp,
  runId: `run-${lane}`,
  payload: { lane_id: lane, from_state: 'in_review', to_state: 'blocked', reason }
});

export const executionOutcome = (id: string, lane: string, outcome: string, summary: string): RepositoryEventSpec => ({
  id,
  eventType: 'execution_outcome',
  payload: { lane_id: lane, outcome, summary }
});

/** A repository-event-only index in the shape `events.ts` wrote up to v0.79.0: no `kind`, no temporal `events[]`. */
export const writeRepositoryOnlyIndex = (root: string, total: number): void =>
  writeRepoJson(root, '.playbook/memory/index.json', {
    schemaVersion: '1.0',
    generatedAt: '2026-11-01T00:00:00Z',
    total_events: total,
    by_event_type: { lane_transition: { count: total, latest_timestamp: '2026-11-01T00:00:00Z' } }
  });

// `runs` sets related_runs on its own (improve derives one run id per cited event); it defaults to the event ids.
// `sourceEvidence` replaces the `event:` refs for non-event evidence (router, route, signal refs).
export type KnowledgeCandidateSpec = {
  id: string;
  stage: 'candidate' | 'proposed' | 'promoted' | 'compacted' | 'retired';
  evidence?: string[];
  runs?: string[];
  sourceEvidence?: string[];
  family?: string;
};

/** Writes `.playbook/knowledge-candidates.json` in the shape `improve` writes. */
export const writeKnowledgeCandidates = (root: string, candidates: KnowledgeCandidateSpec[]): void =>
  writeRepoJson(root, '.playbook/knowledge-candidates.json', {
    schemaVersion: '1.0',
    kind: 'playbook-knowledge-candidates',
    generatedAt: '2026-11-01T00:00:00Z',
    proposalOnly: true,
    nonAutonomous: true,
    candidates: candidates.map((candidate) => ({
      candidate_id: candidate.id,
      source_evidence: candidate.sourceEvidence ?? (candidate.evidence ?? []).map((eventId) => `event:${eventId}`),
      related_runs: candidate.runs ?? candidate.evidence ?? [],
      related_artifacts: ['.playbook/improvement-candidates.json'],
      pattern_family: candidate.family ?? 'orchestration',
      confidence_score: 0.64,
      lifecycle_stage: candidate.stage,
      promotion_rationale: 'Promotion threshold met with repeated inspectable evidence.',
      retirement_rationale: null,
      gating_tier: 'AUTO-SAFE'
    }))
  });

/** Writes `.playbook/knowledge-promotions.json` transitions (`[candidateId, toStage]`). */
export const writeKnowledgePromotions = (root: string, transitions: Array<[string, string]>): void =>
  writeRepoJson(root, '.playbook/knowledge-promotions.json', {
    schemaVersion: '1.0',
    kind: 'playbook-knowledge-promotions',
    generatedAt: '2026-11-01T00:00:00Z',
    proposalOnly: true,
    nonAutonomous: true,
    transitions: transitions.map(([candidateId, toStage]) => ({
      candidate_id: candidateId,
      from_stage: 'candidate',
      to_stage: toStage,
      governance_gated: false,
      approved: true,
      rationale: 'Promotion threshold met with repeated inspectable evidence.'
    }))
  });

/** Writes `.playbook/knowledge/candidates.json` as `learn draft` does, optionally inside the artifact envelope. */
export const writeLearnDraft = (root: string, themes: string[], options: { envelope?: boolean } = {}): void => {
  const data = {
    schemaVersion: '1.0',
    command: 'learn-draft',
    baseRef: 'origin/main',
    baseSha: 'base-sha',
    headSha: 'head-sha',
    diffContext: true,
    changedFiles: themes.map((theme) => `${theme}/file.ts`),
    candidates: themes.map((theme) => ({
      candidateId: `draft-${theme}`,
      theme,
      evidence: [{ path: `${theme}/file.ts` }],
      dedupe: { kind: 'none' }
    }))
  };
  writeRepoJson(root, '.playbook/knowledge/candidates.json', options.envelope ? { artifact: 'playbook.artifact', checksum: 'sha256:abc', data } : data);
};

/** Writes a playbook note file (`docs/playbook-notes/<name>` unless a full repo path is given). */
export const writeNote = (root: string, name: string, lines: string[]): void =>
  writeRepoFile(root, name.includes('/') ? name : `docs/playbook-notes/${name}`, `${lines.join('\n')}\n`);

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
