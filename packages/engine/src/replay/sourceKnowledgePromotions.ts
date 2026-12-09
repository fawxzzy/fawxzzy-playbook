import fs from 'node:fs';
import path from 'node:path';
import { compareText, sanitizeReplayText, tokenizeReplayText } from './text.js';
import { emptySourceReport, finalizeSourceReport, type ReplaySourceRead, type ReplayUnit } from './units.js';

export const KNOWLEDGE_CANDIDATES_RELATIVE_PATH = '.playbook/knowledge-candidates.json' as const;
export const KNOWLEDGE_PROMOTIONS_RELATIVE_PATH = '.playbook/knowledge-promotions.json' as const;

/** Stages that count as evidence. These labels are written by automation; they are not owner approval. */
const EVIDENCE_STAGES = new Set(['proposed', 'promoted', 'compacted']);
/**
 * Stages that are improve's proposals for the candidate queue. 'promoted' is the label v0.79.0 and earlier wrote for
 * the same automated threshold; it is read as a proposal too, because only a human promote command promotes.
 */
const PROPOSAL_STAGES = new Set(['proposed', 'promoted']);

type KnowledgeEntry = {
  id: string;
  stage: string | null;
  sourcePath: string;
  family: string | null;
  rationale: string | null;
  evidence: string[];
  /** Event ids cited as `event:<id>` or `memory-event:<id>` in source_evidence: the observations recurrence counts. */
  sourceEvents: string[];
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const asString = (value: unknown): string | null => (typeof value === 'string' && value.trim().length > 0 ? value.trim() : null);

const asStringList = (value: unknown): string[] => (Array.isArray(value) ? value.map(asString).filter((entry): entry is string => entry !== null) : []);

const readEntries = (relativePath: string, payload: unknown): KnowledgeEntry[] => {
  const record = asRecord(payload);
  if (!record) return [];
  if (relativePath === KNOWLEDGE_CANDIDATES_RELATIVE_PATH) {
    return (Array.isArray(record.candidates) ? record.candidates : []).flatMap((raw) => {
      const entry = asRecord(raw);
      const id = asString(entry?.candidate_id);
      if (!entry || !id) return [];
      return [{
        id,
        stage: asString(entry.lifecycle_stage),
        sourcePath: relativePath,
        family: asString(entry.pattern_family),
        rationale: asString(entry.promotion_rationale),
        evidence: [...asStringList(entry.source_evidence), ...asStringList(entry.related_runs)],
        sourceEvents: asStringList(entry.source_evidence).flatMap((ref) => {
          const match = /^(?:memory-)?event:(.+)$/.exec(ref);
          return match ? [match[1]] : [];
        })
      }];
    });
  }
  return (Array.isArray(record.transitions) ? record.transitions : []).flatMap((raw) => {
    const entry = asRecord(raw);
    const id = asString(entry?.candidate_id);
    if (!entry || !id) return [];
    return [{ id, stage: asString(entry.to_stage), sourcePath: relativePath, family: null, rationale: asString(entry.rationale), evidence: [], sourceEvents: [] }];
  });
};

const describeId = (id: string, family: string | null): string => {
  const withoutPrefix = id.replace(/^improvement_/, '');
  return family && withoutPrefix.startsWith(`${family}_`) ? withoutPrefix.slice(family.length + 1) : withoutPrefix;
};

/** Source d: items improve labelled proposed (legacy: promoted) or compacted in the knowledge candidate and promotion artifacts. */
export const readKnowledgePromotionReplaySource = (projectRoot: string): ReplaySourceRead => {
  const paths = [KNOWLEDGE_CANDIDATES_RELATIVE_PATH, KNOWLEDGE_PROMOTIONS_RELATIVE_PATH];
  const report = emptySourceReport(paths);
  const byId = new Map<string, KnowledgeEntry[]>();

  for (const relativePath of paths) {
    const filePath = path.join(projectRoot, relativePath);
    if (!fs.existsSync(filePath)) continue;
    let payload: unknown;
    try {
      payload = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (error) {
      report.skipped.push({ path: relativePath, reason: `invalid JSON: ${error instanceof Error ? error.message : String(error)}` });
      continue;
    }
    report.filesRead += 1;
    for (const entry of readEntries(relativePath, payload)) byId.set(entry.id, [...(byId.get(entry.id) ?? []), entry]);
  }

  const units: ReplayUnit[] = [];
  for (const id of [...byId.keys()].sort(compareText)) {
    const entries = byId.get(id) ?? [];
    const evidenceEntry = entries.find((entry) => entry.stage !== null && EVIDENCE_STAGES.has(entry.stage));
    if (!evidenceEntry) {
      report.unitsIgnored += 1;
      continue;
    }
    const family = entries.map((entry) => entry.family).find((value): value is string => value !== null) ?? null;
    const rationale = entries.map((entry) => entry.rationale).find((value): value is string => value !== null) ?? null;
    const evidence = [...new Set(entries.flatMap((entry) => entry.evidence).map((value) => value.replace(/^event:/, '')))].sort(compareText);
    const description = describeId(id, family);
    const sourcePath = entries[0].sourcePath;
    const isProposal = PROPOSAL_STAGES.has(evidenceEntry.stage as string);
    // A proposal counts one recurrence per distinct source event it cites, so improve's repeated observations reach
    // the candidate queue (the replay gate needs two). Related runs (improve derives one per event) and non-event refs
    // (router, route, signal and synthetic evidence counters) are not separate observations and never add a unit.
    // A compacted item stays one unit: evidence only.
    const sourceEvents = [...new Set(entries.flatMap((entry) => entry.sourceEvents))].sort(compareText);
    const recurrenceRefs = isProposal && sourceEvents.length > 1 ? sourceEvents : [null];
    const title = isProposal
      ? `Knowledge proposed by improve: ${description.replace(/_/g, ' ')}`
      : `Knowledge labelled ${evidenceEntry.stage}: ${description.replace(/_/g, ' ')}`;
    const summary = isProposal
      ? `Knowledge candidate ${id} is proposed by improve in ${evidenceEntry.sourcePath}${evidenceEntry.stage === 'promoted' ? ' (legacy label "promoted")' : ''}${rationale ? ` (${rationale})` : ''}. Proposal only: needs a human "playbook memory promote".`
      : `Knowledge candidate ${id} is labelled ${evidenceEntry.stage} in ${evidenceEntry.sourcePath}${rationale ? ` (${rationale})` : ''}. Automation label: evidence only, not owner approval.`;
    for (const ref of recurrenceRefs) {
      units.push({
        source: 'knowledge-promotions',
        unitId: ref === null ? `knowledge-candidate:${id}` : `knowledge-candidate:${id}@${ref}`,
        sourcePath,
        groupKey: `knowledge:${id}`,
        recurrenceKey: ref === null ? id : `${id}@${ref}`,
        runId: null,
        createdAt: null,
        modules: [],
        ruleIds: [],
        kind: 'pattern',
        title: sanitizeReplayText(title),
        summary: sanitizeReplayText(summary),
        module: family ?? 'knowledge',
        ruleId: `knowledge-promotion.${family ?? 'unknown-family'}`,
        failureShape: description,
        tokens: tokenizeReplayText(description.replace(/_/g, ' ')),
        linkIds: evidence,
        severity: 'low',
        recurrenceWeight: 1,
        blastRadius: 1,
        crossModuleSpread: 1,
        ownershipDocsGap: 0,
        novelSuccessfulRemediationSignal: 0
      });
    }
  }

  report.unitsFound = units.length;
  return { source: 'knowledge-promotions', report: finalizeSourceReport(report), units };
};
