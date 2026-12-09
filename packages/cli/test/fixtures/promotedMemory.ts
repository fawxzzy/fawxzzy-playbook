import fs from 'node:fs';
import path from 'node:path';

// Shared test data for the canonical promoted memory store (.playbook/memory/knowledge) read by
// `ask|explain|query --with-memory`, `patterns list` and `ai-context`.
export const PROMOTED_PATTERN_KNOWLEDGE_ID = 'pattern-workouts';

export const writePromotedPatternKnowledge = (repo: string): void => {
  const filePath = path.join(repo, '.playbook', 'memory', 'knowledge', 'patterns.json');
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(
    filePath,
    JSON.stringify({
      schemaVersion: '1.0',
      artifact: 'memory-knowledge',
      kind: 'pattern',
      generatedAt: '2026-01-02T00:00:00.000Z',
      entries: [
        {
          knowledgeId: PROMOTED_PATTERN_KNOWLEDGE_ID,
          candidateId: 'pattern-review:candidate-workouts:abc',
          sourceCandidateIds: ['pattern-review:candidate-workouts:abc'],
          sourceEventFingerprints: ['fp-queue'],
          kind: 'pattern',
          title: 'workouts architecture drift',
          summary: 'Workouts keeps drifting from the modular architecture.',
          fingerprint: 'fp-pattern',
          module: 'pattern-review',
          ruleId: 'WORKOUTS_DRIFT',
          failureShape: 'workouts architecture drift',
          promotedAt: '2026-01-02T00:00:00.000Z',
          provenance: [{ eventId: 'candidate-workouts', sourcePath: '.playbook/pattern-review-queue.json', fingerprint: 'fp-queue', runId: null }],
          status: 'active',
          supersedes: [],
          supersededBy: []
        },
        {
          knowledgeId: 'pattern-workouts-old',
          candidateId: 'pattern-review:candidate-workouts:old',
          sourceCandidateIds: ['pattern-review:candidate-workouts:old'],
          sourceEventFingerprints: ['fp-queue-old'],
          kind: 'pattern',
          title: 'workouts architecture drift (old evidence)',
          summary: 'Superseded entry.',
          fingerprint: 'fp-pattern',
          module: 'pattern-review',
          ruleId: 'WORKOUTS_DRIFT',
          failureShape: 'workouts architecture drift',
          promotedAt: '2026-01-01T00:00:00.000Z',
          provenance: [{ eventId: 'candidate-workouts', sourcePath: '.playbook/pattern-review-queue.json', fingerprint: 'fp-queue-old', runId: null }],
          status: 'superseded',
          supersedes: [],
          supersededBy: [PROMOTED_PATTERN_KNOWLEDGE_ID]
        }
      ]
    })
  );
};

export const writeMemoryCandidates = (repo: string, candidateIds: string[]): void => {
  const filePath = path.join(repo, '.playbook', 'memory', 'candidates.json');
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(
    filePath,
    JSON.stringify({
      schemaVersion: '1.0',
      command: 'memory-replay',
      sourceIndex: '.playbook/memory/index.json',
      generatedAt: '2026-01-03T00:00:00.000Z',
      totalEvents: candidateIds.length,
      clustersEvaluated: candidateIds.length,
      candidates: candidateIds.map((candidateId) => ({ candidateId, kind: 'pattern', title: candidateId }))
    })
  );
};
