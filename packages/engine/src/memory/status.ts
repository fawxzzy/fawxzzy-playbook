import fs from 'node:fs';
import path from 'node:path';
import { MEMORY_CANDIDATES_RELATIVE_PATH, REPLAY_CANDIDATES_RELATIVE_PATH } from '../replay/candidates.js';
import { readNoteLessonReplaySource } from '../replay/sourceNoteLessons.js';
import { REPOSITORY_EVENTS_RELATIVE_DIR } from '../replay/sourceRepositoryEvents.js';
import { readTemporalReplaySource } from '../replay/sourceTemporal.js';
import { compareText } from '../replay/text.js';
import { lookupPromotedMemoryKnowledge, readPromotedCandidateIds } from './inspection.js';

export type MemoryStatus = {
  schemaVersion: '1.0';
  kind: 'playbook-memory-status';
  command: 'memory-status';
  events: {
    repository: { total: number; byType: Record<string, number>; unreadable: number };
    temporal: number;
  };
  noteLessons: { files: number; lessons: number; ignored: number };
  /** total = every queued candidate; open = not yet promoted; promoted = already promoted (by candidateId or sourceCandidateIds). */
  candidates: { path: string; present: boolean; total: number; open: number; promoted: number; byKind: Record<string, number>; bySource: Record<string, number> };
  knowledge: { total: number; byKind: Record<string, number>; byStatus: Record<string, number> };
  lastReplay: { path: string; at: string | null };
};

/** Count map with keys in byte order so the JSON output is deterministic. */
const countBy = (values: string[]): Record<string, number> => {
  const counts = new Map<string, number>();
  values.forEach((value) => counts.set(value, (counts.get(value) ?? 0) + 1));
  return Object.fromEntries([...counts.entries()].sort((left, right) => compareText(left[0], right[0])));
};

const readRepositoryEventCounts = (projectRoot: string): MemoryStatus['events']['repository'] => {
  const eventsDir = path.join(projectRoot, REPOSITORY_EVENTS_RELATIVE_DIR);
  if (!fs.existsSync(eventsDir)) return { total: 0, byType: {}, unreadable: 0 };
  const types: string[] = [];
  let unreadable = 0;
  for (const entry of fs.readdirSync(eventsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(eventsDir, entry.name), 'utf8')) as { event_type?: unknown };
      if (typeof parsed?.event_type === 'string') types.push(parsed.event_type);
    } catch {
      unreadable += 1;
    }
  }
  return { total: types.length, byType: countBy(types), unreadable };
};

const readCandidateCounts = (projectRoot: string): MemoryStatus['candidates'] => {
  const filePath = path.join(projectRoot, MEMORY_CANDIDATES_RELATIVE_PATH);
  const empty = { path: MEMORY_CANDIDATES_RELATIVE_PATH, present: false, total: 0, open: 0, promoted: 0, byKind: {}, bySource: {} };
  if (!fs.existsSync(filePath)) return empty;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as { candidates?: Array<{ candidateId?: unknown; kind?: unknown; source?: unknown }> };
    const candidates = Array.isArray(parsed.candidates) ? parsed.candidates : [];
    // The queue keeps promoted candidates; only the ones no human has decided are still open.
    const promotedIds = readPromotedCandidateIds(projectRoot);
    const promoted = candidates.filter((candidate) => typeof candidate?.candidateId === 'string' && promotedIds.has(candidate.candidateId)).length;
    return {
      path: MEMORY_CANDIDATES_RELATIVE_PATH,
      present: true,
      total: candidates.length,
      open: candidates.length - promoted,
      promoted,
      byKind: countBy(candidates.map((candidate) => (typeof candidate.kind === 'string' ? candidate.kind : 'unknown'))),
      bySource: countBy(candidates.map((candidate) => (typeof candidate.source === 'string' ? candidate.source : 'unknown')))
    };
  } catch {
    return empty;
  }
};

const readKnowledgeCounts = (projectRoot: string): MemoryStatus['knowledge'] => {
  try {
    const entries = lookupPromotedMemoryKnowledge(projectRoot, { includeSuperseded: true });
    return { total: entries.length, byKind: countBy(entries.map((entry) => entry.kind)), byStatus: countBy(entries.map((entry) => entry.status)) };
  } catch {
    return { total: 0, byKind: {}, byStatus: {} };
  }
};

/** Read-only summary of the memory loop: what was collected, what replay produced, what a human promoted. */
export const buildMemoryStatus = (projectRoot: string): MemoryStatus => {
  const notes = readNoteLessonReplaySource(projectRoot).report;
  const replayPath = path.join(projectRoot, REPLAY_CANDIDATES_RELATIVE_PATH);
  return {
    schemaVersion: '1.0',
    kind: 'playbook-memory-status',
    command: 'memory-status',
    events: {
      repository: readRepositoryEventCounts(projectRoot),
      temporal: readTemporalReplaySource(projectRoot).report.unitsFound
    },
    noteLessons: { files: notes.filesRead, lessons: notes.unitsFound, ignored: notes.unitsIgnored },
    candidates: readCandidateCounts(projectRoot),
    knowledge: readKnowledgeCounts(projectRoot),
    lastReplay: { path: REPLAY_CANDIDATES_RELATIVE_PATH, at: fs.existsSync(replayPath) ? fs.statSync(replayPath).mtime.toISOString() : null }
  };
};
