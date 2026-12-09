import fs from 'node:fs';

/**
 * `.playbook/memory/index.json` has two writers: the repository event log (`events.ts`, owns the
 * `total_events`/`by_event_type` counters) and temporal memory capture (`index.ts`, owns `kind`,
 * `events[]` and the lookup maps). The published `repository-memory-index` contract pins `events[]`
 * inside this one file, so both writers keep it and each must carry the other's keys through
 * unchanged when it rewrites the file.
 */
export const TEMPORAL_INDEX_KEYS = ['kind', 'events', 'byModule', 'byRule', 'byFingerprint'] as const;
export const REPOSITORY_INDEX_KEYS = ['total_events', 'by_event_type'] as const;

export const readSharedIndexRecord = (filePath: string): Record<string, unknown> => {
  if (!fs.existsSync(filePath)) return {};
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

export const pickIndexKeys = (record: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(keys.filter((key) => record[key] !== undefined).map((key) => [key, record[key]]));
