export type MemoryCandidateKind = 'decision' | 'pattern' | 'failure_mode' | 'invariant' | 'open_question';

export type MemoryReplayEventReference = {
  eventId: string;
  relativePath: string;
};

export type MemoryReplayIndex = {
  schemaVersion?: string;
  events: MemoryReplayEventReference[];
};

export type MemoryReplayCandidateProvenance = {
  eventId: string;
  sourcePath: string;
  fingerprint: string;
  runId: string | null;
};

export type MemoryReplaySalienceFactors = {
  severity: number;
  recurrenceCount: number;
  blastRadius: number;
  crossModuleSpread: number;
  ownershipDocsGap: number;
  novelSuccessfulRemediationSignal: number;
};

export type MemoryReplayCandidateSupersession = {
  evolutionOrdinal: number;
  priorCandidateIds: string[];
  supersedesCandidateIds: string[];
};

export type MemoryReplaySourceId = 'temporal-events' | 'repository-events' | 'note-lessons' | 'knowledge-promotions' | 'learn-draft';

export type MemoryReplaySkippedInput = {
  path: string;
  reason: string;
};

export type MemoryReplaySourceReport = {
  /** Repo-relative files or folders this source reads. */
  paths: string[];
  /** `read`: every file read; `partial`: some files skipped; `missing`: nothing to read; `unreadable`: present but not parseable. */
  status: 'read' | 'partial' | 'missing' | 'unreadable';
  filesRead: number;
  /** Evidence units found (events, lessons, promoted items) before the recurrence gate. */
  unitsFound: number;
  /** Units the source looked at and deliberately left out (for example successful repository events). */
  unitsIgnored: number;
  skipped: MemoryReplaySkippedInput[];
};

export type MemoryReplaySourcesBlock = Record<MemoryReplaySourceId, MemoryReplaySourceReport>;

export type MemoryReplayThresholdReport = {
  /** A cluster becomes a candidate with at least this many recurrences or two different sources. */
  minRecurrence: number;
  maxCandidates: number;
  /** Clusters that did not pass the recurrence/multi-source gate. */
  belowThresholdClusters: number;
  belowThresholdUnits: number;
  /** Clusters that passed the gate but fell outside the candidate cap. */
  overCapClusters: number;
  /** Clusters that passed the gate but were excluded because they carry no cause (bare `outcome:<status>`, e.g. outcome:partial). */
  excludedCauselessClusters: number;
  excludedCauselessUnits: number;
};

/** The memory-pressure admission decision for this replay, and whether the candidate queue was rewritten. */
export type MemoryReplayAdmissionReport = {
  band: 'normal' | 'warm' | 'pressure' | 'critical';
  action: 'admit' | 'dedupe' | 'rollup' | 'skip';
  reason: string;
  written: boolean;
};

export type MemoryReplayCandidate = {
  candidateId: string;
  kind: MemoryCandidateKind;
  /** Primary evidence source of the cluster. */
  source?: MemoryReplaySourceId;
  /** Every evidence source joined in the cluster (sorted). */
  sources?: MemoryReplaySourceId[];
  title: string;
  summary: string;
  clusterKey: string;
  salienceScore: number;
  salienceFactors: MemoryReplaySalienceFactors;
  fingerprint: string;
  module: string;
  ruleId: string;
  failureShape: string;
  eventCount: number;
  provenance: MemoryReplayCandidateProvenance[];
  lastSeenAt?: string;
  supersession: MemoryReplayCandidateSupersession;
};

export type SessionReplayEvidenceArtifact = {
  schemaVersion: '1.0';
  kind: 'playbook-session-replay-evidence';
  generatedAt: string;
  memoryIndex: {
    path: '.playbook/memory/index.json';
    eventCount: number;
  };
  replayInputs: Array<{
    eventId: string;
    sourcePath: string;
    fingerprint: string;
    runId: string | null;
    scope: {
      modules: string[];
      ruleIds: string[];
    };
  }>;
  authority: {
    mutation: 'read-only';
    promotion: 'review-required';
  };
};

export type MemoryReplayResult = {
  schemaVersion: '1.0';
  command: 'memory-replay';
  sourceIndex: '.playbook/memory/index.json';
  generatedAt: string;
  totalEvents: number;
  clustersEvaluated: number;
  sources?: MemoryReplaySourcesBlock;
  threshold?: MemoryReplayThresholdReport;
  candidates: MemoryReplayCandidate[];
  replayEvidence?: SessionReplayEvidenceArtifact;
  admission?: MemoryReplayAdmissionReport;
};
