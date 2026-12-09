import fs from 'node:fs';
import path from 'node:path';
import {
  MODULE_DIGESTS_RELATIVE_PATH,
  buildRiskAwareContextSummary,
  readConsumedRuntimeManifestsArtifact,
  readModuleDigestsArtifact,
  resolveContextSnapshotCache,
  RUNTIME_MANIFESTS_RELATIVE_PATH
} from '@zachariahredfield/playbook-engine';
import { ExitCode } from '../lib/cliContract.js';
import { listRegisteredCommands } from './index.js';

const PROMOTED_KNOWLEDGE_STORE = '.playbook/memory/knowledge' as const;
const PROMOTED_KNOWLEDGE_ARTIFACTS = {
  decision: `${PROMOTED_KNOWLEDGE_STORE}/decisions.json`,
  pattern: `${PROMOTED_KNOWLEDGE_STORE}/patterns.json`,
  failure_mode: `${PROMOTED_KNOWLEDGE_STORE}/failure-modes.json`,
  invariant: `${PROMOTED_KNOWLEDGE_STORE}/invariants.json`
} as const;
const MEMORY_CANDIDATES_ARTIFACT = '.playbook/memory/candidates.json' as const;
const PATTERN_REVIEW_QUEUE_ARTIFACT = '.playbook/pattern-review-queue.json' as const;

type PromotedKnowledgeKind = keyof typeof PROMOTED_KNOWLEDGE_ARTIFACTS;

type PromotedKnowledgeKindState = { artifact: string; present: boolean; readable: boolean; entries: number; active: number };
type PendingCandidateState = { artifact: string; present: boolean; readable: boolean; count: number };

type AiContextMemoryState = {
  promotedKnowledge: {
    store: typeof PROMOTED_KNOWLEDGE_STORE;
    totalActive: number;
    byKind: Record<PromotedKnowledgeKind, PromotedKnowledgeKindState>;
  };
  pendingCandidates: {
    memoryReplay: PendingCandidateState;
    patternReview: PendingCandidateState;
  };
};

type AiContextResult = {
  schemaVersion: '1.0';
  command: 'ai-context';
  repo: {
    summary: string;
    architecture: 'modular-monolith';
    localCliPreferred: boolean;
  };
  repositoryIntelligence: {
    artifact: '.playbook/repo-index.json';
    moduleDigestsArtifact: '.playbook/module-digests.json';
    moduleDigestsAvailable: boolean;
    moduleDigestCount: number;
    available: boolean;
    commands: string[];
  };
  controlPlaneArtifacts: {
    policyEvaluation: '.playbook/policy-evaluation.json';
    policyApplyResult: '.playbook/policy-apply-result.json';
    session: '.playbook/session.json';
    cycleState: '.playbook/cycle-state.json';
    cycleHistory: '.playbook/cycle-history.json';
    improvementCandidates: '.playbook/improvement-candidates.json';
    prReview: '.playbook/pr-review.json';
  };
  runtimeManifests: {
    artifact: typeof RUNTIME_MANIFESTS_RELATIVE_PATH;
    manifestsCount: number;
    manifests: unknown[];
  };
  operatingLadder: {
    preferredCommandOrder: [
      'ai-context',
      'ai-contract',
      'context',
      'index',
      'query',
      'explain',
      'ask --repo-context',
      'rules',
      'verify',
      'direct-file-inspection-if-needed'
    ];
    recommendedBootstrap: [
      'pnpm -r build',
      'node packages/cli/dist/main.js ai-context --json',
      'node packages/cli/dist/main.js context --json'
    ];
    remediationWorkflow: ['verify', 'explain', 'plan', 'apply', 'verify'];
  };
  productCommands: Array<{
    name: string;
    example: string;
  }>;
  riskAwareContext: ReturnType<typeof buildRiskAwareContextSummary>;
  memoryState: AiContextMemoryState;
  guidance: {
    preferPlaybookCommands: true;
    authorityRule: string;
    localExecutionRule: string;
    failureMode: string;
    memoryCommandFamily: {
      available: boolean;
      preferredCommands: ['memory events --json', 'memory knowledge --json', 'memory candidates --json'];
    };
    promotedKnowledgeGuidance: string;
    candidateKnowledgeGuidance: string;
  };
};

// Static guidance is built per call (not cached) so a CLI upgrade never serves stale guidance text from an older snapshot.
const buildAiContextGuidance = (): AiContextResult['guidance'] => ({
  preferPlaybookCommands: true,
  authorityRule: 'Playbook command outputs are authoritative over ad-hoc repository inference when command coverage exists.',
  localExecutionRule: 'Inside the Playbook repository, use local built CLI entrypoints for branch-accurate validation.',
  failureMode: 'Agent drift occurs when AI tools bypass Playbook command outputs and reason directly from stale or incomplete file inspection.',
  memoryCommandFamily: {
    available: true,
    preferredCommands: ['memory events --json', 'memory knowledge --json', 'memory candidates --json']
  },
  promotedKnowledgeGuidance:
    'Prefer promoted knowledge (.playbook/memory/knowledge) for retrieval and planning support because it is reviewed and stable doctrine; read it back with `playbook ask "<question>" --repo-context --with-memory`, `playbook explain <target> --with-memory` or `playbook query <field> --with-memory`.',
  candidateKnowledgeGuidance:
    'Treat candidates as advisory-only signals until reviewed promotion; never treat candidate artifacts as authoritative doctrine. Build them with `playbook memory replay`, review them with `playbook memory candidates --json`, and promote one with `playbook memory promote <candidate-id>` (review-queue patterns: `playbook patterns promote --id <id> --decision approve`).'
});

const buildAiContextSnapshot = (cwd: string): Omit<AiContextResult, 'memoryState' | 'guidance'> => {
  const indexFile = path.join(cwd, '.playbook', 'repo-index.json');
  const runtimeManifestArtifact = readConsumedRuntimeManifestsArtifact(cwd);
  const moduleDigests = readModuleDigestsArtifact(cwd);
  const riskAwareContext = buildRiskAwareContextSummary(cwd);

  return {
    schemaVersion: '1.0',
    command: 'ai-context',
    repo: {
      summary: 'Playbook is an AI-aware engineering governance CLI with deterministic command contracts.',
      architecture: 'modular-monolith',
      localCliPreferred: true
    },
    repositoryIntelligence: {
      artifact: '.playbook/repo-index.json',
      moduleDigestsArtifact: MODULE_DIGESTS_RELATIVE_PATH,
      moduleDigestsAvailable: moduleDigests !== null,
      moduleDigestCount: moduleDigests?.modules.length ?? 0,
      available: fs.existsSync(indexFile),
      commands: ['index', 'query', 'deps', 'ask', 'explain']
    },
    controlPlaneArtifacts: {
      policyEvaluation: '.playbook/policy-evaluation.json',
      policyApplyResult: '.playbook/policy-apply-result.json',
      session: '.playbook/session.json',
      cycleState: '.playbook/cycle-state.json',
      cycleHistory: '.playbook/cycle-history.json',
      improvementCandidates: '.playbook/improvement-candidates.json',
      prReview: '.playbook/pr-review.json'
    },
    runtimeManifests: {
      artifact: RUNTIME_MANIFESTS_RELATIVE_PATH,
      manifestsCount: runtimeManifestArtifact.manifests.length,
      manifests: runtimeManifestArtifact.manifests
    },
    operatingLadder: {
      preferredCommandOrder: [
        'ai-context',
        'ai-contract',
        'context',
        'index',
        'query',
        'explain',
        'ask --repo-context',
        'rules',
        'verify',
        'direct-file-inspection-if-needed'
      ],
      recommendedBootstrap: [
        'pnpm -r build',
        'node packages/cli/dist/main.js ai-context --json',
        'node packages/cli/dist/main.js context --json'
      ],
      remediationWorkflow: ['verify', 'explain', 'plan', 'apply', 'verify']
    },
    productCommands: listRegisteredCommands()
      .filter((entry) => ['ai-context', 'ai-contract', 'context', 'index', 'query', 'ask', 'explain', 'verify', 'plan', 'apply'].includes(entry.name))
      .map((entry) => {
        const example =
          entry.name === 'query'
            ? 'playbook query modules --json'
            : entry.name === 'ask'
              ? 'playbook ask \"where should a new feature live?\" --repo-context --with-memory --json'
              : entry.name === 'explain'
                ? 'playbook explain architecture --json'
                : entry.name === 'apply'
                  ? 'playbook apply --from-plan .playbook/plan.json'
                  : `playbook ${entry.name}${entry.name === 'ai-context' || entry.name === 'context' || entry.name === 'index' || entry.name === 'verify' || entry.name === 'plan' ? ' --json' : ''}`;

        return { name: entry.name, example };
      }),
    riskAwareContext
  };
};

type ArtifactRead = { present: boolean; readable: boolean; value: unknown };

const readArtifact = (cwd: string, relativePath: string): ArtifactRead => {
  const fullPath = path.join(cwd, relativePath);
  if (!fs.existsSync(fullPath)) return { present: false, readable: true, value: null };
  try {
    return { present: true, readable: true, value: JSON.parse(fs.readFileSync(fullPath, 'utf8')) as unknown };
  } catch {
    return { present: true, readable: false, value: null };
  }
};

const arrayField = (value: unknown, field: string): unknown[] => {
  const candidate = value && typeof value === 'object' ? (value as Record<string, unknown>)[field] : undefined;
  return Array.isArray(candidate) ? candidate : [];
};

type KnowledgeEntryShape = { status?: unknown; supersededBy?: unknown; candidateId?: unknown; sourceCandidateIds?: unknown };

const isActiveKnowledgeEntry = (entry: KnowledgeEntryShape): boolean =>
  entry.status === 'active' && (!Array.isArray(entry.supersededBy) || entry.supersededBy.length === 0);

// Read live (outside the context snapshot cache, whose source artifacts exclude memory files) so the counts
// always match the memory artifacts on disk.
const readAiContextMemoryState = (cwd: string): AiContextMemoryState => {
  const promotedCandidateIds = new Set<string>();
  const byKind = {} as Record<PromotedKnowledgeKind, PromotedKnowledgeKindState>;

  for (const kind of Object.keys(PROMOTED_KNOWLEDGE_ARTIFACTS) as PromotedKnowledgeKind[]) {
    const artifact = PROMOTED_KNOWLEDGE_ARTIFACTS[kind];
    const read = readArtifact(cwd, artifact);
    const entries = arrayField(read.value, 'entries') as KnowledgeEntryShape[];
    for (const entry of entries) {
      if (typeof entry.candidateId === 'string') promotedCandidateIds.add(entry.candidateId);
      if (Array.isArray(entry.sourceCandidateIds)) {
        for (const id of entry.sourceCandidateIds) if (typeof id === 'string') promotedCandidateIds.add(id);
      }
    }
    byKind[kind] = { artifact, present: read.present, readable: read.readable, entries: entries.length, active: entries.filter(isActiveKnowledgeEntry).length };
  }

  const replay = readArtifact(cwd, MEMORY_CANDIDATES_ARTIFACT);
  const pendingReplay = arrayField(replay.value, 'candidates').filter((candidate) => {
    const candidateId = candidate && typeof candidate === 'object' ? (candidate as { candidateId?: unknown }).candidateId : undefined;
    return typeof candidateId !== 'string' || !promotedCandidateIds.has(candidateId);
  });
  const queue = readArtifact(cwd, PATTERN_REVIEW_QUEUE_ARTIFACT);

  return {
    promotedKnowledge: {
      store: PROMOTED_KNOWLEDGE_STORE,
      totalActive: Object.values(byKind).reduce((total, state) => total + state.active, 0),
      byKind
    },
    pendingCandidates: {
      memoryReplay: { artifact: MEMORY_CANDIDATES_ARTIFACT, present: replay.present, readable: replay.readable, count: pendingReplay.length },
      patternReview: { artifact: PATTERN_REVIEW_QUEUE_ARTIFACT, present: queue.present, readable: queue.readable, count: arrayField(queue.value, 'candidates').length }
    }
  };
};

const buildAiContextResult = (cwd: string): AiContextResult => {
  const cached = resolveContextSnapshotCache({
    projectRoot: cwd,
    scope: { kind: 'repo', id: 'root' },
    shapingLevel: 'ai-context',
    riskTier: 'ai-context',
    sourceArtifacts: ['.playbook/repo-index.json', '.playbook/repo-graph.json', '.playbook/module-digests.json', '.playbook/runtime-manifests.json', '.playbook/ai-contract.json'],
    buildSnapshot: () => buildAiContextSnapshot(cwd)
  });

  // Snapshots cached by older CLI versions may still carry a guidance block; always replace it.
  const snapshot: Record<string, unknown> = { ...cached.snapshot };
  delete snapshot.guidance;
  return {
    ...(snapshot as Omit<AiContextResult, 'memoryState' | 'guidance'>),
    memoryState: readAiContextMemoryState(cwd),
    guidance: buildAiContextGuidance()
  };
};

const printText = (result: AiContextResult): void => {
  console.log('Playbook AI Context');
  console.log('');
  console.log('Repository');
  console.log(result.repo.summary);
  console.log(`Architecture: ${result.repo.architecture}`);
  console.log(`Local CLI preferred: ${result.repo.localCliPreferred ? 'yes' : 'no'}`);
  console.log('');
  console.log('Repository Intelligence');
  console.log(`Artifact: ${result.repositoryIntelligence.artifact}`);
  console.log(`Available: ${result.repositoryIntelligence.available ? 'yes' : 'no'}`);
  console.log(`Module digests artifact: ${result.repositoryIntelligence.moduleDigestsArtifact}`);
  console.log(`Module digests available: ${result.repositoryIntelligence.moduleDigestsAvailable ? 'yes' : 'no'}`);
  console.log(`Module digest count: ${result.repositoryIntelligence.moduleDigestCount}`);
  console.log(`Commands: ${result.repositoryIntelligence.commands.join(', ')}`);
  console.log('');
  console.log('Control Plane Artifacts');
  console.log(`Policy evaluation: ${result.controlPlaneArtifacts.policyEvaluation}`);
  console.log(`Policy apply result: ${result.controlPlaneArtifacts.policyApplyResult}`);
  console.log(`Session: ${result.controlPlaneArtifacts.session}`);
  console.log(`Cycle state: ${result.controlPlaneArtifacts.cycleState}`);
  console.log(`Cycle history: ${result.controlPlaneArtifacts.cycleHistory}`);
  console.log(`Improvement candidates: ${result.controlPlaneArtifacts.improvementCandidates}`);
  console.log(`PR review: ${result.controlPlaneArtifacts.prReview}`);
  console.log('');
  console.log('Runtime Manifests');
  console.log(`Artifact: ${result.runtimeManifests.artifact}`);
  console.log(`Manifests: ${result.runtimeManifests.manifestsCount}`);
  console.log('');
  console.log('Risk-aware Context Shaping');
  console.log(`Available: ${result.riskAwareContext ? 'yes' : 'no'}`);
  if (result.riskAwareContext) {
    console.log(`High-risk modules: ${result.riskAwareContext.highRiskModules}`);
    console.log(`Low-risk modules: ${result.riskAwareContext.lowRiskModules}`);
    console.log(`Depth mapping: high=${result.riskAwareContext.defaultDepthByTier.high}, low=${result.riskAwareContext.defaultDepthByTier.low}`);
  }
  console.log('');
  console.log('AI Operating Ladder');
  console.log(result.operatingLadder.preferredCommandOrder.join(' -> '));
  console.log('');
  console.log('Recommended Bootstrap');
  for (const command of result.operatingLadder.recommendedBootstrap) {
    console.log(command);
  }
  console.log('');
  console.log('Canonical Remediation Workflow');
  console.log(result.operatingLadder.remediationWorkflow.join(' -> '));
  console.log('');
  console.log('Memory Guidance');
  console.log(`Memory command family available: ${result.guidance.memoryCommandFamily.available ? 'yes' : 'no'}`);
  console.log(`Preferred commands: ${result.guidance.memoryCommandFamily.preferredCommands.join(', ')}`);
  const promoted = result.memoryState.promotedKnowledge;
  const kindCounts = (Object.keys(promoted.byKind) as PromotedKnowledgeKind[]).map((kind) => `${kind} ${promoted.byKind[kind].active}`).join(', ');
  console.log(`Promoted knowledge entries (active): ${promoted.totalActive} (${kindCounts})`);
  const pending = result.memoryState.pendingCandidates;
  console.log(`Pending candidates: memory replay ${pending.memoryReplay.count}, pattern review ${pending.patternReview.count}`);
  console.log(`Promoted knowledge: ${result.guidance.promotedKnowledgeGuidance}`);
  console.log(`Candidate knowledge: ${result.guidance.candidateKnowledgeGuidance}`);
};

export const runAiContext = async (cwd: string, options: { format: 'text' | 'json'; quiet: boolean }): Promise<number> => {
  const result = buildAiContextResult(cwd);

  if (options.format === 'json') {
    console.log(JSON.stringify(result, null, 2));
    return ExitCode.Success;
  }

  if (!options.quiet) {
    printText(result);
  }

  return ExitCode.Success;
};
