import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { queryRepositoryIndex } from '../src/query/repoQuery.js';
import { queryDependencies } from '../src/query/dependencies.js';
import { queryImpact } from '../src/query/impact.js';
import { queryRisk } from '../src/query/risk.js';
import { queryDocsCoverage } from '../src/query/docsCoverage.js';
import { queryRuleOwners } from '../src/query/ruleOwners.js';
import { queryModuleOwners } from '../src/query/moduleOwners.js';
import { queryTestHotspots } from '../src/query/testHotspots.js';
import { queryPatterns } from '../src/query/patterns.js';

const createRepo = (name: string): string => fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));

const writeRepoIndex = (repo: string, payload: Record<string, unknown>): void => {
  const indexPath = path.join(repo, '.playbook', 'repo-index.json');
  fs.mkdirSync(path.dirname(indexPath), { recursive: true });
  fs.writeFileSync(indexPath, JSON.stringify(payload, null, 2));
};


const writeModuleOwners = (repo: string, payload: Record<string, unknown>): void => {
  const ownersPath = path.join(repo, '.playbook', 'module-owners.json');
  fs.mkdirSync(path.dirname(ownersPath), { recursive: true });
  fs.writeFileSync(ownersPath, JSON.stringify(payload, null, 2));
};


const writeMemoryFixtures = (repo: string): void => {
  const memoryDir = path.join(repo, '.playbook', 'memory');
  fs.mkdirSync(path.join(memoryDir, 'knowledge'), { recursive: true });
  fs.mkdirSync(path.join(memoryDir, 'events'), { recursive: true });

  fs.writeFileSync(
    path.join(memoryDir, 'knowledge', 'patterns.json'),
    JSON.stringify(
      {
        schemaVersion: '1.0',
        artifact: 'memory-knowledge',
        kind: 'pattern',
        generatedAt: '2026-01-03T00:00:00.000Z',
        entries: [
          {
            knowledgeId: 'mk-promoted-1',
            candidateId: 'candidate-workouts-knowledge',
            sourceCandidateIds: ['candidate-workouts-knowledge'],
            sourceEventFingerprints: ['fp-workouts'],
            kind: 'pattern',
            title: 'Workouts pattern stabilization',
            summary: 'Workouts reliability pattern promoted from repeated evidence.',
            fingerprint: 'fp-workouts',
            module: 'workouts',
            ruleId: 'PB-V08-GRAPH-MEMORY-001',
            failureShape: 'query-retrieval',
            promotedAt: '2026-01-02T00:00:00.000Z',
            provenance: [
              { eventId: 'evt-workouts', sourcePath: 'events/evt-workouts.json', fingerprint: 'fp-workouts', runId: null }
            ],
            status: 'active',
            supersedes: [],
            supersededBy: []
          },
          {
            knowledgeId: 'mk-superseded',
            candidateId: 'candidate-stale',
            sourceCandidateIds: ['candidate-stale'],
            sourceEventFingerprints: ['fp-stale'],
            kind: 'pattern',
            title: 'Superseded knowledge',
            summary: 'This should be filtered.',
            fingerprint: 'fp-stale',
            module: 'workouts',
            ruleId: 'PB-V08-GRAPH-MEMORY-001',
            failureShape: 'query-retrieval',
            promotedAt: '2025-01-01T00:00:00.000Z',
            provenance: [
              { eventId: 'evt-stale', sourcePath: 'events/evt-stale.json', fingerprint: 'fp-stale', runId: null }
            ],
            status: 'superseded',
            supersedes: [],
            supersededBy: ['mk-promoted-1']
          }
        ]
      },
      null,
      2
    )
  );

  fs.writeFileSync(
    path.join(memoryDir, 'candidates.json'),
    JSON.stringify(
      {
        schemaVersion: '1.0',
        command: 'memory-replay',
        sourceIndex: '.playbook/memory/index.json',
        generatedAt: '2026-01-03T00:00:00.000Z',
        totalEvents: 2,
        clustersEvaluated: 2,
        candidates: [
          {
            candidateId: 'candidate-workouts-knowledge',
            kind: 'pattern',
            title: 'Workouts candidate duplicate',
            summary: 'Should be suppressed when promoted candidate exists.',
            clusterKey: 'workouts',
            salienceScore: 0.9,
            salienceFactors: {
              severity: 1, recurrenceCount: 1, blastRadius: 1, crossModuleSpread: 1, ownershipDocsGap: 0, novelSuccessfulRemediationSignal: 0
            },
            fingerprint: 'fp-workouts',
            module: 'workouts',
            ruleId: 'PB-V08-GRAPH-MEMORY-001',
            failureShape: 'query-retrieval',
            eventCount: 1,
            provenance: [
              { eventId: 'evt-workouts', sourcePath: 'events/evt-workouts.json', fingerprint: 'fp-workouts', runId: null }
            ],
            lastSeenAt: '2099-01-02T00:00:00.000Z',
            supersession: { evolutionOrdinal: 1, priorCandidateIds: [], supersedesCandidateIds: [] }
          },
          {
            candidateId: 'candidate-auth-knowledge',
            kind: 'decision',
            title: 'Auth memory candidate',
            summary: 'Candidate-only memory entry.',
            clusterKey: 'auth',
            salienceScore: 0.7,
            salienceFactors: {
              severity: 1, recurrenceCount: 1, blastRadius: 1, crossModuleSpread: 1, ownershipDocsGap: 0, novelSuccessfulRemediationSignal: 0
            },
            fingerprint: 'fp-auth',
            module: 'auth',
            ruleId: 'PB-V08-MEMORY-SYSTEM-001',
            failureShape: 'docs-gap',
            eventCount: 1,
            provenance: [
              { eventId: 'evt-auth', sourcePath: 'events/evt-auth.json', fingerprint: 'fp-auth', runId: null }
            ],
            lastSeenAt: '2099-01-02T00:00:00.000Z',
            supersession: { evolutionOrdinal: 1, priorCandidateIds: [], supersedesCandidateIds: [] }
          },
          {
            candidateId: 'candidate-very-old',
            kind: 'pattern',
            title: 'Old stale candidate',
            summary: 'Should be excluded as stale.',
            clusterKey: 'old',
            salienceScore: 0.1,
            salienceFactors: {
              severity: 0, recurrenceCount: 0, blastRadius: 0, crossModuleSpread: 0, ownershipDocsGap: 0, novelSuccessfulRemediationSignal: 0
            },
            fingerprint: 'fp-old',
            module: 'workouts',
            ruleId: 'PB-V08-GRAPH-MEMORY-001',
            failureShape: 'old-shape',
            eventCount: 1,
            provenance: [
              { eventId: 'evt-old', sourcePath: 'events/evt-old.json', fingerprint: 'fp-old', runId: null }
            ],
            lastSeenAt: '2000-01-01T00:00:00.000Z',
            supersession: { evolutionOrdinal: 1, priorCandidateIds: [], supersedesCandidateIds: [] }
          }
        ]
      },
      null,
      2
    )
  );

  fs.writeFileSync(path.join(memoryDir, 'events', 'evt-workouts.json'), JSON.stringify({
    schemaVersion: '1.0', eventInstanceId: 'evt-workouts', eventFingerprint: 'fp-workouts', kind: 'verify-failure', createdAt: '2026-01-02T00:00:00.000Z',
    subjectModules: ['workouts'], ruleIds: ['PB-V08-GRAPH-MEMORY-001'], evidenceRefs: []
  }));
  fs.writeFileSync(path.join(memoryDir, 'events', 'evt-auth.json'), JSON.stringify({
    schemaVersion: '1.0', eventInstanceId: 'evt-auth', eventFingerprint: 'fp-auth', kind: 'verify-failure', createdAt: '2026-01-02T00:00:00.000Z',
    subjectModules: ['auth'], ruleIds: ['PB-V08-MEMORY-SYSTEM-001'], evidenceRefs: []
  }));
};

describe('queryRepositoryIndex', () => {
  it('reads .playbook/repo-index.json and returns requested fields', () => {
    const repo = createRepo('playbook-repo-query');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'nextjs',
      language: 'typescript',
      architecture: 'modular-monolith',
      modules: [
        { name: 'users', dependencies: [] },
        { name: 'workouts', dependencies: ['users'] }
      ],
      dependencies: [{ from: 'users', to: 'workouts', type: 'source-import' }],
      workspace: [{ name: 'users', path: 'packages/users', role: 'package', dependsOn: [] }],
      tests: [{ module: 'users', tests_present: true, coverage_estimate: 'unknown' }],
      configs: [{ name: 'tsconfig', path: 'tsconfig.json', present: true }],
      database: 'supabase',
      rules: ['requireNotesOnChanges']
    });

    expect(queryRepositoryIndex(repo, 'architecture')).toEqual({ field: 'architecture', result: 'modular-monolith' });
    expect(queryRepositoryIndex(repo, 'modules')).toEqual({
      field: 'modules',
      result: [
        { name: 'users', dependencies: [] },
        { name: 'workouts', dependencies: ['users'] }
      ]
    });
    expect(queryRepositoryIndex(repo, 'deps')).toEqual({
      field: 'dependencies',
      result: [{ from: 'users', to: 'workouts', type: 'source-import' }]
    });
    expect(queryRepositoryIndex(repo, 'tests')).toEqual({
      field: 'tests',
      result: [{ module: 'users', tests_present: true, coverage_estimate: 'unknown' }]
    });
  });

  it('normalizes natural language query field requests to supported fields', () => {
    const repo = createRepo('playbook-repo-query-natural-language');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'modular-monolith',
      modules: [{ name: 'api', dependencies: [] }],
      dependencies: [],
      workspace: [],
      tests: [],
      configs: [],
      database: 'none',
      rules: ['notes.missing']
    });

    expect(queryRepositoryIndex(repo, 'list modules')).toEqual({ field: 'modules', result: [{ name: 'api', dependencies: [] }] });
  });


  it('keeps default query output unchanged when memory is not requested', () => {
    const repo = createRepo('playbook-repo-query-default-no-memory');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'modular-monolith',
      modules: [{ name: 'auth', dependencies: [] }, { name: 'workouts', dependencies: ['auth'] }],
      dependencies: [],
      workspace: [],
      tests: [],
      configs: [],
      database: 'none',
      rules: []
    });
    writeMemoryFixtures(repo);

    expect(queryRepositoryIndex(repo, 'modules')).toEqual({
      field: 'modules',
      result: [{ name: 'auth', dependencies: [] }, { name: 'workouts', dependencies: ['auth'] }]
    });
  });

  it('returns memory knowledge only when withMemory is enabled and prioritizes promoted entries with provenance', () => {
    const repo = createRepo('playbook-repo-query-with-memory-knowledge');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'modular-monolith',
      modules: [{ name: 'auth', dependencies: [] }, { name: 'workouts', dependencies: ['auth'] }],
      dependencies: [],
      workspace: [],
      tests: [],
      configs: [],
      database: 'none',
      rules: []
    });
    writeMemoryFixtures(repo);

    const result = queryRepositoryIndex(repo, 'modules', { withMemory: true });

    expect(result.memoryKnowledge?.length).toBeGreaterThan(0);
    expect(result.memoryKnowledge?.[0]?.source).toBe('promoted');
    expect(result.memoryKnowledge?.some((entry) => entry.source === 'candidate' && entry.candidateId === 'candidate-auth-knowledge')).toBe(true);
    expect(result.memoryKnowledge?.some((entry) => entry.candidateId === 'candidate-workouts-knowledge' && entry.source === 'candidate')).toBe(false);
    expect(result.memoryKnowledge?.some((entry) => entry.candidateId === 'candidate-stale')).toBe(false);

    const promoted = result.memoryKnowledge?.find((entry) => entry.source === 'promoted');
    expect(promoted?.knowledgeId).toBe('mk-promoted-1');
    expect(promoted?.provenance[0]?.event?.eventInstanceId).toBe('evt-workouts');
  });

  it('does not list a candidate merged into a promoted entry through sourceCandidateIds', () => {
    const repo = createRepo('playbook-repo-query-with-memory-merged-candidate');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'modular-monolith',
      modules: [{ name: 'auth', dependencies: [] }, { name: 'workouts', dependencies: ['auth'] }],
      dependencies: [],
      workspace: [],
      tests: [],
      configs: [],
      database: 'none',
      rules: []
    });
    writeMemoryFixtures(repo);
    const patternsPath = path.join(repo, '.playbook', 'memory', 'knowledge', 'patterns.json');
    const patterns = JSON.parse(fs.readFileSync(patternsPath, 'utf8')) as { entries: Array<{ sourceCandidateIds: string[] }> };
    patterns.entries[0]!.sourceCandidateIds.push('candidate-auth-knowledge');
    fs.writeFileSync(patternsPath, JSON.stringify(patterns));

    const result = queryRepositoryIndex(repo, 'modules', { withMemory: true });

    expect(result.memoryKnowledge?.filter((entry) => entry.source === 'candidate').map((entry) => entry.candidateId)).toEqual([]);
  });

  describe('governed doctrine layer under withMemory', () => {
    const writeDoctrine = (repo: string, records: Array<Record<string, unknown>>, schemaVersion = 'atlas-engineering-doctrine-registry.v1'): void => {
      const file = path.join(repo, 'docs', 'doctrine', 'atlas-engineering-doctrine-registry.v1.json');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ schema_version: schemaVersion, registry_id: 'atlas-engineering-doctrine-registry', records }, null, 2));
    };
    const record = (id: string, lifecycle: string, statement: string, truthClass = 'universal-doctrine', appliesTo = 'Repository modules'): Record<string, unknown> => ({
      id,
      kind: 'rule',
      lifecycle,
      statement,
      scope: { truth_class: truthClass, applies_to: appliesTo, excludes: [] },
      evidence: [
        { evidence_id: 'e-b', authority: 'canonical-playbook', ref: 'docs/b.md', note: 'n' },
        { evidence_id: 'e-a', authority: 'canonical-playbook', ref: 'docs/a.md', note: 'n' }
      ]
    });
    const setup = (name: string): string => {
      const repo = createRepo(name);
      writeRepoIndex(repo, {
        schemaVersion: '1.0',
        framework: 'node',
        language: 'typescript',
        architecture: 'modular-monolith',
        modules: [{ name: 'auth', dependencies: [] }],
        dependencies: [],
        workspace: [],
        tests: [],
        configs: [],
        database: 'none',
        rules: []
      });
      return repo;
    };

    it('is absent-safe: no doctrine registry means an empty layer and an unavailable source', () => {
      const repo = setup('playbook-repo-query-doctrine-absent');
      const result = queryRepositoryIndex(repo, 'modules', { withMemory: true });
      expect(result.doctrineHits).toEqual([]);
      expect(result.memorySources?.find((source) => source.kind === 'doctrine-registry')).toMatchObject({
        artifact: 'docs/doctrine/atlas-engineering-doctrine-registry.v1.json',
        available: false,
        records: 0
      });
    });

    it('returns only promoted records with provenance in stable order', () => {
      const repo = setup('playbook-repo-query-doctrine-present');
      writeDoctrine(repo, [
        record('rule-z-modules', 'promoted', 'Modules keep explicit boundaries.'),
        record('rule-a-modules', 'promoted', 'Modules declare owners.'),
        record('rule-candidate-modules', 'candidate', 'Modules might do something.'),
        record('rule-retired-modules', 'retired', 'Modules old rule.'),
        record('rule-imported-modules', 'promoted', 'Modules imported claim.', 'imported-provenance'),
        record('rule-unrelated', 'promoted', 'Totally different subject.', 'universal-doctrine', 'Elsewhere')
      ]);

      const result = queryRepositoryIndex(repo, 'modules', { withMemory: true });
      expect(result.doctrineHits?.map((hit) => hit.id)).toEqual(['rule-a-modules', 'rule-z-modules']);
      expect(result.doctrineHits?.[0]).toMatchObject({
        status: 'promoted',
        kind: 'rule',
        statement: 'Modules declare owners.',
        provenance: {
          sourceFile: 'docs/doctrine/atlas-engineering-doctrine-registry.v1.json',
          entryId: 'rule-a-modules',
          status: 'promoted',
          evidenceRefs: ['docs/a.md', 'docs/b.md']
        }
      });
      expect(result.memorySources?.find((source) => source.kind === 'doctrine-registry')).toMatchObject({ available: true, records: 3 });
      expect(queryRepositoryIndex(repo, 'modules', { withMemory: true })).toEqual(result);
    });

    it('ignores an unrecognized registry schema version without throwing', () => {
      const repo = setup('playbook-repo-query-doctrine-unrecognized');
      writeDoctrine(repo, [record('rule-a-modules', 'promoted', 'Modules declare owners.')], 'something-else.v9');
      expect(queryRepositoryIndex(repo, 'modules', { withMemory: true }).doctrineHits).toEqual([]);
    });

    it('leaves default (non-memory) output identical whether or not doctrine exists', () => {
      const repo = setup('playbook-repo-query-doctrine-flag-off');
      const before = queryRepositoryIndex(repo, 'modules');
      writeDoctrine(repo, [record('rule-a-modules', 'promoted', 'Modules declare owners.')]);
      const after = queryRepositoryIndex(repo, 'modules');
      expect(after).toEqual(before);
      expect(after).not.toHaveProperty('doctrineHits');
      expect(after).not.toHaveProperty('memorySources');
    });
  });

  it('returns dependencies query payloads', () => {
    const repo = createRepo('playbook-repo-query-dependencies');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'modular-monolith',
      modules: [
        { name: 'auth', dependencies: [] },
        { name: 'workouts', dependencies: ['auth'] }
      ],
      dependencies: [],
      workspace: [],
      tests: [],
      configs: [],
      database: 'none',
      rules: []
    });

    expect(queryDependencies(repo)).toEqual({
      schemaVersion: '1.0',
      command: 'query',
      type: 'dependencies',
      module: null,
      dependencies: [
        { name: 'auth', dependencies: [] },
        { name: 'workouts', dependencies: ['auth'] }
      ]
    });

    expect(queryDependencies(repo, 'workouts')).toEqual({
      schemaVersion: '1.0',
      command: 'query',
      type: 'dependencies',
      module: 'workouts',
      resolvedTarget: { input: 'workouts', kind: 'module', selector: 'workouts', canonical: 'module:workouts', matched: true },
      dependencies: ['auth']
    });
  });


  it('returns impact query payloads including transitive dependents', () => {
    const repo = createRepo('playbook-repo-query-impact');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'modular-monolith',
      modules: [
        { name: 'auth', dependencies: [] },
        { name: 'db', dependencies: [] },
        { name: 'workouts', dependencies: ['auth', 'db'] },
        { name: 'analytics', dependencies: ['workouts'] }
      ],
      database: 'none',
      rules: []
    });

    const workoutsImpact = queryImpact(repo, 'workouts');
    expect(workoutsImpact.query).toBe('impact');
    expect(workoutsImpact.target).toBe('workouts');
    expect(workoutsImpact.module).toEqual({ name: 'workouts', path: 'src/workouts', type: 'module' });
    expect(workoutsImpact.impact.dependencies).toEqual(['auth', 'db']);
    expect(workoutsImpact.impact.directDependents).toEqual(['analytics']);
    expect(workoutsImpact.impact.dependents).toEqual(['analytics']);
    expect(workoutsImpact.impact.docs).toEqual([]);
    expect(workoutsImpact.impact.rules).toEqual([]);

    const dbImpact = queryImpact(repo, 'db');
    expect(dbImpact.impact.dependencies).toEqual([]);
    expect(dbImpact.impact.directDependents).toEqual(['workouts']);
    expect(dbImpact.impact.dependents).toEqual(['analytics', 'workouts']);

    const analyticsImpact = queryImpact(repo, 'analytics');
    expect(analyticsImpact.impact.dependencies).toEqual(['workouts']);
    expect(analyticsImpact.impact.directDependents).toEqual([]);
    expect(analyticsImpact.impact.dependents).toEqual([]);
  });



  it('reports the feature folder as the impact module path when the module lives under src/features', () => {
    const repo = createRepo('playbook-repo-query-impact-feature-path');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'modular-monolith',
      modules: [
        { name: 'app', dependencies: ['day-editor'] },
        { name: 'day-editor', dependencies: [] }
      ],
      database: 'none',
      rules: []
    });
    fs.mkdirSync(path.join(repo, 'src', 'app'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'src', 'features', 'day-editor'), { recursive: true });

    expect(queryImpact(repo, 'day-editor').module).toEqual({ name: 'day-editor', path: 'src/features/day-editor', type: 'module' });
    expect(queryImpact(repo, 'app').module).toEqual({ name: 'app', path: 'src/app', type: 'module' });
  });

  it('returns low risk payloads for isolated modules', () => {
    const repo = createRepo('playbook-repo-query-risk-low');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'modular-monolith',
      modules: [
        { name: 'auth', dependencies: [] },
        { name: 'workouts', dependencies: ['auth'] },
        { name: 'billing', dependencies: [] }
      ],
      database: 'none',
      rules: []
    });

    const result = queryRisk(repo, 'billing');

    expect(result.module).toBe('billing');
    expect(result.signals.dependents).toBe(0);
    expect(result.signals.transitiveImpact).toBe(0);
    expect(result.signals.verifyFailures).toBe(0);
    expect(result.warnings).toEqual([
      'Verify failure signal unavailable; no .playbook/verify-report.json, .playbook/verify.json, .playbook/findings.json, or .playbook/plan.json verify payload found.'
    ]);
  });

  it('returns high risk payloads for architectural hubs with verify failures', () => {
    const repo = createRepo('playbook-repo-query-risk-high');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'modular-monolith',
      modules: [
        { name: 'auth', dependencies: [] },
        { name: 'workouts', dependencies: ['auth'] },
        { name: 'analytics', dependencies: ['auth'] },
        { name: 'billing', dependencies: ['auth'] },
        { name: 'notifications', dependencies: ['workouts'] }
      ],
      database: 'none',
      rules: []
    });

    const verifyPath = path.join(repo, '.playbook', 'verify-report.json');
    fs.writeFileSync(
      verifyPath,
      JSON.stringify({
        schemaVersion: '1.0',
        command: 'verify',
        failures: [
          { id: 'verify.failure.auth.config', message: 'auth module has policy gaps' },
          { id: 'verify.failure.auth.routes', message: 'auth routes are missing notes' }
        ]
      })
    );

    const result = queryRisk(repo, 'auth');

    expect(result.riskLevel).toBe('high');
    expect(result.signals.isArchitecturalHub).toBe(true);
    expect(result.signals.verifyFailures).toBe(2);
    expect(result.reasons).toContain('High reverse dependency fan-in');
    expect(result.reasons).toContain('Large transitive impact radius');
    expect(result.reasons).toContain('Active verify failures associated with this module');
  });

  it('scores risk for a module literally named architecture', () => {
    const repo = createRepo('playbook-repo-query-risk-architecture-module');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'layered',
      modules: [
        { name: 'architecture', dependencies: [] },
        { name: 'auth', dependencies: ['architecture'] }
      ],
      database: 'none',
      rules: []
    });

    const result = queryRisk(repo, 'architecture');

    expect(result.module).toBe('architecture');
    expect(result.resolvedTarget.kind).toBe('module');
    expect(result.signals.dependents).toBe(1);
    expect(result.signals.transitiveImpact).toBe(1);
  });

  it('does not count a module in a dependency cycle as its own transitive dependent', () => {
    const repo = createRepo('playbook-repo-query-risk-cycle');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'modular-monolith',
      modules: [
        { name: 'a', dependencies: ['b'] },
        { name: 'b', dependencies: ['a'] },
        { name: 'c', dependencies: [] }
      ],
      database: 'none',
      rules: []
    });

    const result = queryRisk(repo, 'a');

    expect(result.signals.dependents).toBe(1);
    expect(result.signals.transitiveImpact).toBe(1);
    expect(queryImpact(repo, 'a').impact.dependents).toEqual(['b']);
  });



  it('degrades gracefully with deterministic warning when verify artifacts contain invalid JSON wrappers', () => {
    const repo = createRepo('playbook-repo-query-risk-corrupt-artifact');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'modular-monolith',
      modules: [
        { name: 'auth', dependencies: [] },
        { name: 'workouts', dependencies: ['auth'] }
      ],
      dependencies: [],
      workspace: [],
      tests: [],
      configs: [],
      database: 'none',
      rules: []
    });

    const verifyPath = path.join(repo, '.playbook', 'findings.json');
    fs.mkdirSync(path.dirname(verifyPath), { recursive: true });
    fs.writeFileSync(verifyPath, 'wrapper contamination\n{\n  "command": "verify"\n}\n', 'utf8');

    const result = queryRisk(repo, 'auth');

    expect(result.signals.verifyFailures).toBe(0);
    expect(result.warnings?.[0]).toContain('optional artifact');
    expect(result.warnings?.[0]).toContain('.playbook/findings.json');
    expect(result.warnings?.[0]).toContain('Regenerate artifacts with CLI-owned output flags');
  });


  it('degrades gracefully when verify artifacts contain UTF-16/BOM-like malformed content', () => {
    const repo = createRepo('playbook-repo-query-risk-corrupt-utf16');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'modular-monolith',
      modules: [
        { name: 'auth', dependencies: [] },
        { name: 'workouts', dependencies: ['auth'] }
      ],
      dependencies: [],
      workspace: [],
      tests: [],
      configs: [],
      database: 'none',
      rules: []
    });

    const verifyPath = path.join(repo, '.playbook', 'plan.json');
    fs.mkdirSync(path.dirname(verifyPath), { recursive: true });
    fs.writeFileSync(verifyPath, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('{"command":"plan"}', 'utf16le')]));

    const result = queryRisk(repo, 'auth');

    expect(result.signals.verifyFailures).toBe(0);
    expect(result.warnings?.[0]).toContain('.playbook/plan.json');
    expect(result.warnings?.[0]).toContain('optional artifact');
  });


  it('returns docs coverage for mixed documentation states', () => {
    const repo = createRepo('playbook-repo-query-docs-coverage');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'modular-monolith',
      modules: [
        { name: 'auth', dependencies: [] },
        { name: 'workouts', dependencies: ['auth'] },
        { name: 'analytics', dependencies: ['workouts'] }
      ],
      database: 'none',
      rules: []
    });

    fs.mkdirSync(path.join(repo, 'docs', 'modules'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'docs', 'ARCHITECTURE.md'), '# Architecture\n\n## Auth\nAuth module owns access control.\n');
    fs.writeFileSync(path.join(repo, 'docs', 'modules', 'workouts.md'), '# Workouts\nDetails\n');

    expect(queryDocsCoverage(repo)).toEqual({
      schemaVersion: '1.0',
      command: 'query',
      type: 'docs-coverage',
      modules: [
        { module: 'analytics', documented: false, sources: [] },
        { module: 'auth', documented: true, sources: ['docs/ARCHITECTURE.md'] },
        { module: 'workouts', documented: true, sources: ['docs/modules/workouts.md'] }
      ],
      summary: {
        totalModules: 3,
        documentedModules: 2,
        undocumentedModules: 1
      }
    });
  });

  it('returns docs coverage for a specific module', () => {
    const repo = createRepo('playbook-repo-query-docs-coverage-single');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'modular-monolith',
      modules: [
        { name: 'auth', dependencies: [] },
        { name: 'workouts', dependencies: ['auth'] }
      ],
      dependencies: [],
      workspace: [],
      tests: [],
      configs: [],
      database: 'none',
      rules: []
    });

    fs.mkdirSync(path.join(repo, 'docs', 'modules'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'docs', 'modules', 'workouts.md'), '# Workouts\nDetails\n');

    expect(queryDocsCoverage(repo, 'workouts')).toEqual({
      schemaVersion: '1.0',
      command: 'query',
      type: 'docs-coverage',
      modules: [{ module: 'workouts', documented: true, sources: ['docs/modules/workouts.md'] }],
      summary: {
        totalModules: 1,
        documentedModules: 1,
        undocumentedModules: 0
      }
    });
  });

  it('skips node_modules and .playbookignore matches when collecting docs coverage sources', () => {
    const repo = createRepo('playbook-repo-query-docs-coverage-ignores');
    writeRepoIndex(repo, { schemaVersion: '1.0', modules: [{ name: 'workouts', dependencies: [] }], rules: [] });
    fs.mkdirSync(path.join(repo, 'docs', 'modules'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'docs', 'generated'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'docs', 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.playbookignore'), 'docs/generated/\n');
    fs.writeFileSync(path.join(repo, 'docs', 'modules', 'workouts.md'), '# Workouts\n');
    fs.writeFileSync(path.join(repo, 'docs', 'generated', 'workouts-api.md'), '# Workouts API\n');
    fs.writeFileSync(path.join(repo, 'docs', 'node_modules', 'pkg', 'workouts.md'), '# Workouts\n');

    expect(queryDocsCoverage(repo, 'workouts').modules).toEqual([
      { module: 'workouts', documented: true, sources: ['docs/modules/workouts.md'] }
    ]);
  });

  it('returns deterministic test hotspot findings for broad retrieval patterns', () => {
    const repo = createRepo('playbook-repo-query-test-hotspots');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'modular-monolith',
      modules: [
        { name: 'auth', dependencies: [] },
        { name: 'workouts', dependencies: ['auth'] }
      ],
      dependencies: [],
      workspace: [],
      tests: [],
      configs: [],
      database: 'none',
      rules: []
    });

    const testFilePath = path.join(repo, 'packages', 'cli', 'src', 'commands', 'query.hotspot.test.ts');
    fs.mkdirSync(path.dirname(testFilePath), { recursive: true });
    fs.writeFileSync(
      testFilePath,
      [
        "import { queryDependencies } from '@zachariahredfield/playbook-engine';",
        '',
        "it('detects broad retrieval', () => {",
        '  const dependencies = queryDependencies(repo);',
        "  const workouts = dependencies.dependencies.find((entry) => entry.name === 'workouts');",
        '  expect(workouts).toBeDefined();',
        '});'
      ].join('\n')
    );

    expect(queryTestHotspots(repo)).toEqual({
      schemaVersion: '1.0',
      command: 'query',
      type: 'test-hotspots',
      hotspots: [
        {
          type: 'broad-retrieval',
          file: 'packages/cli/src/commands/query.hotspot.test.ts',
          line: 4,
          confidence: 'high',
          currentPattern:
            'const dependencies = queryDependencies(repo); followed by dependencies.dependencies.find/filter(...)',
          suggestedReplacementHelper: 'queryDependencies(<repo>, <module>)',
          automationSafety: 'safe-mechanical-refactor'
        }
      ],
      summary: {
        totalHotspots: 1,
        byType: [{ type: 'broad-retrieval', count: 1 }]
      }
    });
  });
  it('throws deterministic errors for unsupported fields', () => {
    const repo = createRepo('playbook-repo-query-unsupported-field');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'javascript',
      architecture: 'modular-monolith',
      modules: [],
      database: 'none',
      rules: []
    });

    expect(() => queryRepositoryIndex(repo, 'docs')).toThrow(
      'playbook query: unsupported field "docs". Supported fields: architecture, framework, language, modules, dependencies, workspace, tests, configs, database, rules.'
    );
  });

  it('throws deterministic errors for unknown dependency modules', () => {
    const repo = createRepo('playbook-repo-query-unknown-module');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'javascript',
      architecture: 'modular-monolith',
      modules: [{ name: 'api', dependencies: [] }],
      dependencies: [],
      workspace: [],
      tests: [],
      configs: [],
      database: 'none',
      rules: []
    });

    expect(() => queryDependencies(repo, 'worker')).toThrow('playbook query dependencies: unknown module "worker".');
    expect(() => queryImpact(repo, 'worker')).toThrow('playbook query impact: unknown module "worker".');
    expect(() => queryRisk(repo, 'worker')).toThrow('playbook query risk: unknown module "worker".');
    expect(() => queryDocsCoverage(repo, 'worker')).toThrow('playbook query docs-coverage: unknown module "worker".');
  });



  it('returns rule owner mappings for all rules', () => {
    const result = queryRuleOwners();

    expect(result).toEqual({
      schemaVersion: '1.0',
      command: 'query',
      type: 'rule-owners',
      rules: [
        {
          ruleId: 'generatedFilesInSync',
          area: 'governance',
          owners: ['governance'],
          remediationType: 'generated-files-in-sync'
        },
        {
          ruleId: 'migrationsAppendOnly',
          area: 'governance',
          owners: ['governance'],
          remediationType: 'migration-append-only'
        },
        {
          ruleId: 'notes.empty',
          area: 'governance',
          owners: ['governance'],
          remediationType: 'notes-maintenance'
        },
        {
          ruleId: 'notes.missing',
          area: 'governance',
          owners: ['governance'],
          remediationType: 'notes-maintenance'
        },
        {
          ruleId: 'PB001',
          area: 'documentation',
          owners: ['docs'],
          remediationType: 'docs-sync'
        },
        {
          ruleId: 'protected-doc.governance',
          area: 'governance',
          owners: ['docs'],
          remediationType: 'protected-doc-consolidation'
        },
        {
          ruleId: 'release.version-governance',
          area: 'release',
          owners: ['release'],
          remediationType: 'version-changelog-sync'
        },
        {
          ruleId: 'requireNotesOnChanges',
          area: 'governance',
          owners: ['governance'],
          remediationType: 'notes-maintenance'
        },
        {
          ruleId: 'requireTestRegistration',
          area: 'quality',
          owners: ['testing'],
          remediationType: 'test-registration'
        },
        {
          ruleId: 'verify.rule.tests.required',
          area: 'quality',
          owners: ['cli', 'testing'],
          remediationType: 'test-coverage'
        }
      ]
    });
  });

  it('returns a single rule ownership mapping', () => {
    expect(queryRuleOwners('PB001')).toEqual({
      schemaVersion: '1.0',
      command: 'query',
      type: 'rule-owners',
      rule: {
        ruleId: 'PB001',
        area: 'documentation',
        owners: ['docs'],
        remediationType: 'docs-sync'
      }
    });
  });

  it('throws deterministic errors for unknown rule owner queries', () => {
    expect(() => queryRuleOwners('PB404')).toThrow('playbook query rule-owners: unknown rule "PB404".');
  });


  it('returns module owner mappings for all modules with deterministic fallback values', () => {
    const repo = createRepo('playbook-repo-query-module-owners-all');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'modular-monolith',
      modules: [
        { name: 'auth', dependencies: [] },
        { name: 'workouts', dependencies: ['auth'] }
      ],
      dependencies: [],
      workspace: [],
      tests: [],
      configs: [],
      database: 'none',
      rules: []
    });
    writeModuleOwners(repo, {
      workouts: { owners: ['fitness'], area: 'product' }
    });

    expect(queryModuleOwners(repo)).toEqual({
      schemaVersion: '1.0',
      command: 'query',
      type: 'module-owners',
      contract: {
        minimumFields: ['owners', 'area', 'sourceLocation'],
        metadataPath: '.playbook/module-owners.json'
      },
      diagnostics: [
        'Some indexed modules are missing ownership mappings and are marked unresolved-mapping.',
        'Ownership metadata is configured without sourceLocation for one or more modules.'
      ],
      modules: [
        {
          name: 'auth',
          owners: [],
          area: 'unassigned',
          ownership: { status: 'unresolved-mapping', source: '.playbook/module-owners.json', sourceLocation: undefined }
        },
        {
          name: 'workouts',
          owners: ['fitness'],
          area: 'product',
          ownership: { status: 'configured', source: '.playbook/module-owners.json', sourceLocation: undefined }
        }
      ]
    });
  });

  it('returns a single module ownership mapping', () => {
    const repo = createRepo('playbook-repo-query-module-owners-single');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'modular-monolith',
      modules: [
        { name: 'workouts', dependencies: [] }
      ],
      database: 'none',
      rules: []
    });
    writeModuleOwners(repo, {
      workouts: { owners: ['fitness'], area: 'product' }
    });

    expect(queryModuleOwners(repo, 'workouts')).toEqual({
      schemaVersion: '1.0',
      command: 'query',
      type: 'module-owners',
      contract: {
        minimumFields: ['owners', 'area', 'sourceLocation'],
        metadataPath: '.playbook/module-owners.json'
      },
      diagnostics: ['Ownership metadata is configured without sourceLocation for one or more modules.'],
      module: {
        name: 'workouts',
        owners: ['fitness'],
        area: 'product',
        ownership: { status: 'configured', source: '.playbook/module-owners.json', sourceLocation: undefined }
      }
    });
  });

  it('throws deterministic errors for unknown module owner queries', () => {
    const repo = createRepo('playbook-repo-query-module-owners-unknown');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'modular-monolith',
      modules: [{ name: 'workouts', dependencies: [] }],
      database: 'none',
      rules: []
    });

    expect(() => queryModuleOwners(repo, 'missing')).toThrow('playbook query module-owners: unknown module "missing".');
  });

  it('throws deterministic errors when index file is missing', () => {
    const repo = createRepo('playbook-repo-query-missing-index');

    expect(() => queryRepositoryIndex(repo, 'modules')).toThrow(
      'playbook query: missing repository index at .playbook/repo-index.json. Run "playbook index" first.'
    );
  });

  it('throws deterministic errors for unsupported schema version', () => {
    const repo = createRepo('playbook-repo-query-invalid-schema');
    writeRepoIndex(repo, {
      schemaVersion: '2.0',
      framework: 'node',
      language: 'javascript',
      architecture: 'modular-monolith',
      modules: [],
      database: 'none',
      rules: []
    });

    expect(() => queryRepositoryIndex(repo, 'modules')).toThrow(
      'playbook query: unsupported repository index schemaVersion "2.0". Expected "1.0".'
    );
  });


  it('returns compacted patterns from .playbook/patterns.json', () => {
    const repo = createRepo('playbook-repo-query-patterns');
    const patternsPath = path.join(repo, '.playbook', 'patterns.json');
    fs.mkdirSync(path.dirname(patternsPath), { recursive: true });
    fs.writeFileSync(
      patternsPath,
      JSON.stringify({
        schemaVersion: '1.0',
        command: 'pattern-compaction',
        patterns: [
          { id: 'MODULE_TEST_ABSENCE', bucket: 'testing', occurrences: 3, examples: ['module lacks tests'] }
        ]
      })
    );

    expect(queryPatterns(repo)).toEqual({
      schemaVersion: '1.0',
      command: 'pattern-compaction',
      patterns: [{ id: 'MODULE_TEST_ABSENCE', bucket: 'testing', occurrences: 3, examples: ['module lacks tests'] }]
    });
  });

});
