import fs from 'node:fs';
import path from 'node:path';

const PROMOTED_MEMORY_STORE = '.playbook/memory/knowledge' as const;

const KNOWLEDGE_FILES = {
  decision: `${PROMOTED_MEMORY_STORE}/decisions.json`,
  pattern: `${PROMOTED_MEMORY_STORE}/patterns.json`,
  failure_mode: `${PROMOTED_MEMORY_STORE}/failure-modes.json`,
  invariant: `${PROMOTED_MEMORY_STORE}/invariants.json`
} as const;

type PromotedKnowledgeKind = keyof typeof KNOWLEDGE_FILES;

const PROMOTE_HINT =
  'Promote reviewed knowledge with `playbook memory promote <candidate-id>` or `playbook patterns promote --id <id> --decision approve`.';

export type PromotedMemoryReadback = {
  requested: true;
  available: boolean;
  store: typeof PROMOTED_MEMORY_STORE;
  promotedEntries: number;
  byKind: Record<PromotedKnowledgeKind, number>;
  reason: string | null;
};

type KnowledgeEntryShape = { status?: unknown; supersededBy?: unknown };

const isActiveEntry = (entry: KnowledgeEntryShape): boolean =>
  entry.status === 'active' && (!Array.isArray(entry.supersededBy) || entry.supersededBy.length === 0);

// Describes the canonical promoted memory store that `ask|explain|query --with-memory` read, so a missing or empty
// store is reported in the output instead of silently yielding no memory.
export const describePromotedMemoryReadback = (projectRoot: string): PromotedMemoryReadback => {
  const byKind: Record<PromotedKnowledgeKind, number> = { decision: 0, pattern: 0, failure_mode: 0, invariant: 0 };
  let anyPresent = false;

  for (const kind of Object.keys(KNOWLEDGE_FILES) as PromotedKnowledgeKind[]) {
    const relativePath = KNOWLEDGE_FILES[kind];
    const fullPath = path.join(projectRoot, relativePath);
    if (!fs.existsSync(fullPath)) continue;
    anyPresent = true;

    let entries: unknown;
    try {
      entries = (JSON.parse(fs.readFileSync(fullPath, 'utf8')) as { entries?: unknown }).entries;
    } catch {
      return {
        requested: true,
        available: false,
        store: PROMOTED_MEMORY_STORE,
        promotedEntries: 0,
        byKind: { decision: 0, pattern: 0, failure_mode: 0, invariant: 0 },
        reason: `Promoted memory store at ${PROMOTED_MEMORY_STORE} is unreadable: invalid JSON in ${relativePath}.`
      };
    }
    byKind[kind] = Array.isArray(entries) ? (entries as KnowledgeEntryShape[]).filter(isActiveEntry).length : 0;
  }

  const promotedEntries = Object.values(byKind).reduce((total, count) => total + count, 0);
  const reason = !anyPresent
    ? `No promoted memory store at ${PROMOTED_MEMORY_STORE}. ${PROMOTE_HINT}`
    : promotedEntries === 0
      ? `Promoted memory store at ${PROMOTED_MEMORY_STORE} has no active entries. ${PROMOTE_HINT}`
      : null;

  return { requested: true, available: promotedEntries > 0, store: PROMOTED_MEMORY_STORE, promotedEntries, byKind, reason };
};

export const formatPromotedMemoryReadback = (readback: PromotedMemoryReadback): string => {
  if (!readback.available) {
    return `Promoted memory: unavailable. ${readback.reason ?? ''}`.trim();
  }
  const kinds = (Object.keys(readback.byKind) as PromotedKnowledgeKind[]).map((kind) => `${kind} ${readback.byKind[kind]}`).join(', ');
  const noun = readback.promotedEntries === 1 ? 'entry' : 'entries';
  return `Promoted memory: ${readback.promotedEntries} active ${noun} from ${readback.store} (${kinds}).${readback.reason ? ` ${readback.reason}` : ''}`;
};
