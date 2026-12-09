import fs from 'node:fs';
import path from 'node:path';
import { lookupPromotedMemoryKnowledge } from '../memory/inspection.js';

/**
 * Read-only view of human-approved review-queue patterns.
 *
 * The one promoted store is `.playbook/memory/knowledge/*.json` (written only by `memory promote` and
 * `patterns promote --decision approve`). This view derives the older `playbook-promoted-patterns` shape from the
 * canonical pattern entries that came from the review queue, joined with the human decision log for the review
 * fields. A legacy `.playbook/patterns-promoted.json` (written by v0.79.0 and earlier) is read only as a fallback for
 * patterns that are not in the canonical store yet (in any status: a retired or superseded canonical entry keeps its
 * legacy copy hidden), and the view then carries a one-line deprecation note.
 * This module must not import promotionQueue (promotionQueue -> learning/patternConvergence -> this view).
 */

export const CANONICAL_PATTERN_KNOWLEDGE_RELATIVE_PATH = '.playbook/memory/knowledge/patterns.json' as const;
export const LEGACY_PROMOTED_PATTERNS_RELATIVE_PATH = '.playbook/patterns-promoted.json' as const;
const REVIEW_QUEUE_RELATIVE_PATH = '.playbook/pattern-review-queue.json' as const;
const REVIEW_DECISIONS_RELATIVE_PATH = '.playbook/pattern-review-decisions.json' as const;

export const LEGACY_PROMOTED_PATTERNS_DEPRECATION =
  'Deprecated: .playbook/patterns-promoted.json is read as a fallback only; the promoted store is .playbook/memory/knowledge/patterns.json (re-run "playbook patterns promote --id <id> --decision approve" to move an entry).';

export type PromotedPatternDecisionView = {
  candidateId: string;
  decision: 'approve' | 'reject';
  decidedBy: 'human-reviewed-local';
  decidedAt: string;
  rationale: string;
};

export type PromotedPatternReviewRecordView = {
  candidateId: string;
  canonicalPatternName: string;
  whyItExists: string;
  examples: string[];
  confidence: number;
  reusableEngineeringMeaning: string;
  decision: PromotedPatternDecisionView;
};

export type PromotedPatternView = {
  id: string;
  sourceCandidateId: string;
  canonicalPatternName: string;
  whyItExists: string;
  examples: string[];
  confidence: number;
  reusableEngineeringMeaning: string;
  promotedAt: string;
  reviewRecord: PromotedPatternReviewRecordView;
};

export type PromotedPatternsViewArtifact = {
  schemaVersion: '1.0';
  kind: 'playbook-promoted-patterns';
  promotedPatterns: PromotedPatternView[];
  /** Present only when legacy `.playbook/patterns-promoted.json` entries were read as a fallback. */
  deprecation?: string;
};

export type PromotedPatternsViewSources = {
  canonical: number;
  legacy: number;
};

type DecisionEntry = PromotedPatternReviewRecordView & { sourcePatternId?: string };

const readJson = (filePath: string): unknown => {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
  } catch {
    return null;
  }
};

const readLatestApprovals = (repoRoot: string): Map<string, DecisionEntry> => {
  const payload = readJson(path.join(repoRoot, REVIEW_DECISIONS_RELATIVE_PATH)) as { decisions?: unknown } | null;
  const latest = new Map<string, DecisionEntry>();
  for (const raw of Array.isArray(payload?.decisions) ? (payload?.decisions as DecisionEntry[]) : []) {
    if (!raw || typeof raw.candidateId !== 'string') continue;
    if (raw.decision?.decision === 'approve') latest.set(raw.candidateId, raw);
    else latest.delete(raw.candidateId);
  }
  return latest;
};

const readLegacyPatterns = (repoRoot: string): PromotedPatternView[] => {
  const payload = readJson(path.join(repoRoot, LEGACY_PROMOTED_PATTERNS_RELATIVE_PATH)) as
    | { kind?: unknown; promotedPatterns?: unknown }
    | null;
  if (!payload || payload.kind !== 'playbook-promoted-patterns' || !Array.isArray(payload.promotedPatterns)) return [];
  return (payload.promotedPatterns as PromotedPatternView[]).filter(
    (entry) => entry && typeof entry.id === 'string' && typeof entry.sourceCandidateId === 'string'
  );
};

type CanonicalPatternsRead = {
  /** Active review-queue entries, derived into the promoted-patterns shape. */
  derived: PromotedPatternView[];
  /**
   * Pattern ids and review candidate ids of every review-queue canonical entry in ANY status (active, retired,
   * superseded). A legacy entry matching one of these is never read: the canonical store already decided it, and a
   * retired or superseded entry must not come back through the legacy file.
   */
  knownIds: Set<string>;
  knownCandidateIds: Set<string>;
};

const readCanonicalPatterns = (repoRoot: string): CanonicalPatternsRead => {
  const approvals = readLatestApprovals(repoRoot);
  const allEntries = lookupPromotedMemoryKnowledge(repoRoot, { kind: 'pattern', includeSuperseded: true });
  const derived: PromotedPatternView[] = [];
  const knownIds = new Set<string>();
  const knownCandidateIds = new Set<string>();
  for (const entry of allEntries) {
    const reviewProvenance = entry.provenance.find((provenance) => provenance.sourcePath === REVIEW_QUEUE_RELATIVE_PATH);
    if (!reviewProvenance) continue;
    knownIds.add(entry.ruleId);
    knownCandidateIds.add(reviewProvenance.eventId);
    if (entry.status !== 'active' || entry.supersededBy.length > 0) continue;
    const reviewCandidateId = reviewProvenance.eventId;
    const approval = approvals.get(reviewCandidateId);
    const reviewRecord: PromotedPatternReviewRecordView = approval
      ? {
          candidateId: approval.candidateId,
          canonicalPatternName: approval.canonicalPatternName,
          whyItExists: approval.whyItExists,
          examples: approval.examples,
          confidence: approval.confidence,
          reusableEngineeringMeaning: approval.reusableEngineeringMeaning,
          decision: approval.decision
        }
      : {
          candidateId: reviewCandidateId,
          canonicalPatternName: entry.title,
          whyItExists: entry.summary,
          examples: [],
          confidence: 0,
          reusableEngineeringMeaning: entry.summary,
          decision: {
            candidateId: reviewCandidateId,
            decision: 'approve',
            decidedBy: 'human-reviewed-local',
            decidedAt: entry.promotedAt,
            rationale: 'Approved through explicit deterministic local review boundary.'
          }
        };
    derived.push({
      id: entry.ruleId,
      sourceCandidateId: reviewCandidateId,
      canonicalPatternName: reviewRecord.canonicalPatternName,
      whyItExists: reviewRecord.whyItExists,
      examples: reviewRecord.examples,
      confidence: reviewRecord.confidence,
      reusableEngineeringMeaning: reviewRecord.reusableEngineeringMeaning,
      promotedAt: approval?.decision.decidedAt ?? entry.promotedAt,
      reviewRecord
    });
  }
  return { derived, knownIds, knownCandidateIds };
};

export const readPromotedPatternsWithSources = (
  repoRoot: string
): { artifact: PromotedPatternsViewArtifact; sources: PromotedPatternsViewSources; legacyPatterns: PromotedPatternView[] } => {
  const { derived: canonical, knownIds, knownCandidateIds } = readCanonicalPatterns(repoRoot);
  const legacy = readLegacyPatterns(repoRoot).filter(
    (entry) => !knownIds.has(entry.id) && !knownCandidateIds.has(entry.sourceCandidateId)
  );
  const byId = new Map<string, PromotedPatternView>();
  for (const entry of [...canonical, ...legacy]) if (!byId.has(entry.id)) byId.set(entry.id, entry);
  const promotedPatterns = [...byId.values()].sort((left, right) => left.id.localeCompare(right.id));
  return {
    artifact: {
      schemaVersion: '1.0',
      kind: 'playbook-promoted-patterns',
      promotedPatterns,
      ...(legacy.length > 0 ? { deprecation: LEGACY_PROMOTED_PATTERNS_DEPRECATION } : {})
    },
    sources: { canonical: canonical.length, legacy: legacy.length },
    legacyPatterns: legacy
  };
};

export const readPromotedPatternsView = (repoRoot: string): PromotedPatternsViewArtifact =>
  readPromotedPatternsWithSources(repoRoot).artifact;
