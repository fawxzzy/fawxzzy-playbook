import fs from 'node:fs';
import path from 'node:path';
import { compareText, sanitizeReplayText, tokenizeReplayText } from './text.js';
import { emptySourceReport, finalizeSourceReport, type ReplaySourceRead, type ReplayUnit } from './units.js';

export const KNOWLEDGE_CANDIDATES_RELATIVE_PATH = '.playbook/knowledge-candidates.json' as const;
export const KNOWLEDGE_PROMOTIONS_RELATIVE_PATH = '.playbook/knowledge-promotions.json' as const;

/** Stages that count as evidence. These labels are written by automation; they are not owner approval. */
const EVIDENCE_STAGES = new Set(['promoted', 'compacted']);

type KnowledgeEntry = {
  id: string;
  stage: string | null;
  sourcePath: string;
  family: string | null;
  rationale: string | null;
  evidence: string[];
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
        evidence: [...asStringList(entry.source_evidence), ...asStringList(entry.related_runs)]
      }];
    });
  }
  return (Array.isArray(record.transitions) ? record.transitions : []).flatMap((raw) => {
    const entry = asRecord(raw);
    const id = asString(entry?.candidate_id);
    if (!entry || !id) return [];
    return [{ id, stage: asString(entry.to_stage), sourcePath: relativePath, family: null, rationale: asString(entry.rationale), evidence: [] }];
  });
};

const describeId = (id: string, family: string | null): string => {
  const withoutPrefix = id.replace(/^improvement_/, '');
  return family && withoutPrefix.startsWith(`${family}_`) ? withoutPrefix.slice(family.length + 1) : withoutPrefix;
};

/** Source d: items labelled promoted or compacted in the knowledge candidate and promotion artifacts. */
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
    units.push({
      source: 'knowledge-promotions',
      unitId: `knowledge-candidate:${id}`,
      sourcePath,
      groupKey: `knowledge:${id}`,
      recurrenceKey: id,
      runId: null,
      createdAt: null,
      modules: [],
      ruleIds: [],
      kind: 'pattern',
      title: sanitizeReplayText(`Knowledge labelled ${evidenceEntry.stage}: ${description.replace(/_/g, ' ')}`),
      summary: sanitizeReplayText(
        `Knowledge candidate ${id} is labelled ${evidenceEntry.stage} in ${evidenceEntry.sourcePath}${rationale ? ` (${rationale})` : ''}. Automation label: evidence only, not owner approval.`
      ),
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

  report.unitsFound = units.length;
  return { source: 'knowledge-promotions', report: finalizeSourceReport(report), units };
};
