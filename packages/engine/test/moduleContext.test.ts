import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RepositoryIndex } from '../src/indexer/repoIndexer.js';
import { generateRepositoryGraph } from '../src/graph/repoGraph.js';
import { buildModuleContextDigests, readModuleContextDigest, writeModuleContextDigests } from '../src/context/moduleContext.js';
import { buildModuleDigestsArtifact } from '../src/context/moduleDigests.js';

const createRepo = (name: string): string => fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));

const sampleIndex = {
  schemaVersion: '1.0',
  framework: 'node',
  language: 'typescript',
  architecture: 'modular-monolith',
  modules: [
    { name: 'auth', dependencies: [] },
    { name: 'workouts', dependencies: ['auth'] }
  ],
  database: 'none',
  rules: ['PB001']
} as RepositoryIndex;

describe('module context digest', () => {
  it('builds deterministic compressed module digests', () => {
    const repo = createRepo('playbook-module-context');
    fs.mkdirSync(path.join(repo, 'src', 'features', 'auth'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'src', 'features', 'workouts'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'docs'), { recursive: true });
    fs.mkdirSync(path.join(repo, '.playbook'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'features', 'auth', 'index.ts'), 'export const auth = true;\n');
    fs.writeFileSync(path.join(repo, 'src', 'features', 'workouts', 'index.ts'), 'import { auth } from "../auth";\nexport const workouts = auth;\n');
    fs.writeFileSync(path.join(repo, 'docs', 'auth.md'), '# auth\n');
    fs.writeFileSync(path.join(repo, '.playbook', 'verify-report.json'), JSON.stringify({ failures: [] }, null, 2));
    fs.writeFileSync(path.join(repo, '.playbook', 'repo-index.json'), JSON.stringify(sampleIndex, null, 2));

    const graph = generateRepositoryGraph(sampleIndex, new Date('2026-01-01T00:00:00.000Z'));
    const digests = buildModuleContextDigests(repo, sampleIndex, graph, new Date('2026-01-01T00:00:00.000Z'));

    expect(digests[0]).toMatchObject({
      schemaVersion: '1.0',
      kind: 'playbook-module-context-digest',
      module: {
        name: 'auth',
        type: 'module'
      },
      dependencies: [],
      directDependents: ['workouts']
    });
  });

  it('labels each module with the source folder it actually lives in', () => {
    const repo = createRepo('playbook-module-context-paths');
    const index: RepositoryIndex = {
      ...sampleIndex,
      modules: [
        { name: 'auth', dependencies: ['lib'] },
        { name: 'lib', dependencies: [] }
      ]
    };
    fs.mkdirSync(path.join(repo, 'src', 'features', 'auth'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'src', 'lib'), { recursive: true });
    fs.mkdirSync(path.join(repo, '.playbook'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'features', 'auth', 'index.ts'), "import { db } from '@/lib/db';\nexport const auth = db;\n");
    fs.writeFileSync(path.join(repo, 'src', 'lib', 'db.ts'), 'export const db = true;\n');
    fs.writeFileSync(path.join(repo, '.playbook', 'repo-index.json'), JSON.stringify(index, null, 2));

    const graph = generateRepositoryGraph(index, new Date('2026-01-01T00:00:00.000Z'));
    const digests = buildModuleContextDigests(repo, index, graph, new Date('2026-01-01T00:00:00.000Z'));

    expect(digests.map((digest) => digest.module.path)).toEqual(['src/features/auth', 'src/lib']);
  });

  it('degrades risk context when optional verify artifacts are malformed', () => {
    const repo = createRepo('playbook-module-context-malformed-optional-artifact');
    fs.mkdirSync(path.join(repo, 'src', 'features', 'auth'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'src', 'features', 'workouts'), { recursive: true });
    fs.mkdirSync(path.join(repo, '.playbook'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'features', 'auth', 'index.ts'), 'export const auth = true;\n');
    fs.writeFileSync(path.join(repo, 'src', 'features', 'workouts', 'index.ts'), 'import { auth } from "../auth";\nexport const workouts = auth;\n');
    fs.writeFileSync(path.join(repo, '.playbook', 'repo-index.json'), JSON.stringify(sampleIndex, null, 2));
    fs.writeFileSync(path.join(repo, '.playbook', 'findings.json'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('{"command":"verify"}', 'utf16le')]));

    const graph = generateRepositoryGraph(sampleIndex, new Date('2026-01-01T00:00:00.000Z'));
    const digests = buildModuleContextDigests(repo, sampleIndex, graph, new Date('2026-01-01T00:00:00.000Z'));

    expect(digests.length).toBeGreaterThan(0);
    expect(digests[0].risk.signals.some((signal) => signal.includes('warning: playbook query risk: optional artifact'))).toBe(true);
  });


  it('builds a digest for a module literally named architecture', () => {
    const repo = createRepo('playbook-module-context-architecture-module');
    const index: RepositoryIndex = {
      ...sampleIndex,
      architecture: 'layered',
      modules: [
        { name: 'architecture', dependencies: [] },
        { name: 'auth', dependencies: ['architecture'] }
      ]
    };
    fs.mkdirSync(path.join(repo, 'src', 'architecture'), { recursive: true });
    fs.mkdirSync(path.join(repo, '.playbook'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'architecture', 'a.ts'), 'export const a = 1;\n');
    fs.writeFileSync(path.join(repo, '.playbook', 'repo-index.json'), JSON.stringify(index, null, 2));

    const graph = generateRepositoryGraph(index, new Date('2026-01-01T00:00:00.000Z'));
    const digests = buildModuleContextDigests(repo, index, graph, new Date('2026-01-01T00:00:00.000Z'));

    expect(digests.map((digest) => digest.module.name)).toEqual(['architecture', 'auth']);
    expect(digests[0].directDependents).toEqual(['auth']);
    expect(digests[0].files).toEqual({ count: 1, representative: ['src/architecture/a.ts'] });
  });

  it('does not list a module in a dependency cycle as its own dependent', () => {
    const repo = createRepo('playbook-module-context-cycle');
    const index: RepositoryIndex = {
      ...sampleIndex,
      modules: [
        { name: 'auth', dependencies: ['workouts'] },
        { name: 'workouts', dependencies: ['auth'] }
      ]
    };
    fs.mkdirSync(path.join(repo, '.playbook'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.playbook', 'repo-index.json'), JSON.stringify(index, null, 2));

    const graph = generateRepositoryGraph(index, new Date('2026-01-01T00:00:00.000Z'));
    const digests = buildModuleContextDigests(repo, index, graph, new Date('2026-01-01T00:00:00.000Z'));

    expect(digests.map((digest) => [digest.module.name, digest.dependents])).toEqual([
      ['auth', ['workouts']],
      ['workouts', ['auth']]
    ]);

    const compact = buildModuleDigestsArtifact(repo, index, graph);
    expect(compact.modules.map((digest) => [digest.id, digest.dependents.transitive, digest.dependents.transitiveCount])).toEqual([
      ['auth', ['workouts'], 1],
      ['workouts', ['auth'], 1]
    ]);
  });

  it('builds the compact module digest artifact for a module literally named architecture', () => {
    const repo = createRepo('playbook-module-digests-architecture-module');
    const index: RepositoryIndex = {
      ...sampleIndex,
      modules: [
        { name: 'architecture', dependencies: [] },
        { name: 'auth', dependencies: ['architecture'] }
      ]
    };
    fs.mkdirSync(path.join(repo, '.playbook'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.playbook', 'repo-index.json'), JSON.stringify(index, null, 2));

    const graph = generateRepositoryGraph(index, new Date('2026-01-01T00:00:00.000Z'));
    const compact = buildModuleDigestsArtifact(repo, index, graph);

    expect(compact.modules.map((digest) => [digest.id, digest.dependents.direct])).toEqual([
      ['architecture', ['auth']],
      ['auth', []]
    ]);
  });

  it('skips node_modules and .playbookignore matches when collecting doc and test hints', () => {
    const repo = createRepo('playbook-module-context-hint-ignores');
    const writeFile = (relativePath: string, content: string): void => {
      const absolutePath = path.join(repo, ...relativePath.split('/'));
      fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
      fs.writeFileSync(absolutePath, content);
    };
    writeFile('.playbook/repo-index.json', JSON.stringify(sampleIndex, null, 2));
    writeFile('.playbookignore', 'docs/generated/\npackages/core/fixtures/\n');
    writeFile('docs/auth.md', '# auth\n');
    writeFile('docs/generated/auth-api.md', '# auth api\n');
    writeFile('docs/node_modules/pkg/auth.md', '# auth\n');
    writeFile('packages/core/test/auth.test.ts', "it('auth', () => {});\n");
    writeFile('packages/core/fixtures/auth.test.ts', "it('auth', () => {});\n");
    writeFile('packages/core/node_modules/dep/auth.test.ts', "it('auth', () => {});\n");

    const graph = generateRepositoryGraph(sampleIndex, new Date('2026-01-01T00:00:00.000Z'));
    const authDigest = buildModuleContextDigests(repo, sampleIndex, graph, new Date('2026-01-01T00:00:00.000Z'))[0];

    expect(authDigest.module.name).toBe('auth');
    expect(authDigest.docs).toEqual(['docs/auth.md']);
    expect(authDigest.tests).toEqual(['packages/core/test/auth.test.ts']);
  });

  it('writes and reads module digest artifacts', () => {
    const repo = createRepo('playbook-module-context-write');
    fs.mkdirSync(path.join(repo, '.playbook'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.playbook', 'verify-report.json'), JSON.stringify({ failures: [] }, null, 2));
    fs.writeFileSync(path.join(repo, '.playbook', 'repo-index.json'), JSON.stringify(sampleIndex, null, 2));
    const graph = generateRepositoryGraph(sampleIndex, new Date('2026-01-01T00:00:00.000Z'));
    const digests = buildModuleContextDigests(repo, sampleIndex, graph, new Date('2026-01-01T00:00:00.000Z'));

    writeModuleContextDigests(repo, digests);

    const digest = readModuleContextDigest(repo, 'auth');
    expect(digest?.module.name).toBe('auth');
    expect(readModuleContextDigest(repo, 'unknown')).toBeNull();
  });

  // Digests of removed or renamed modules used to stay on disk, and readers prefer digest data over the index.
  it('removes digests of modules that are no longer in the index and keeps other files', () => {
    const repo = createRepo('playbook-module-context-prune');
    fs.mkdirSync(path.join(repo, '.playbook'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.playbook', 'verify-report.json'), JSON.stringify({ failures: [] }, null, 2));
    fs.writeFileSync(path.join(repo, '.playbook', 'repo-index.json'), JSON.stringify(sampleIndex, null, 2));
    const graph = generateRepositoryGraph(sampleIndex, new Date('2026-01-01T00:00:00.000Z'));
    writeModuleContextDigests(repo, buildModuleContextDigests(repo, sampleIndex, graph, new Date('2026-01-01T00:00:00.000Z')));
    const contextDir = path.join(repo, '.playbook', 'context', 'modules');
    fs.writeFileSync(path.join(contextDir, 'notes.txt'), 'keep\n');
    expect(readModuleContextDigest(repo, 'workouts')).not.toBeNull();

    const renamedIndex: RepositoryIndex = { ...sampleIndex, modules: [{ name: 'auth', dependencies: [] }] };
    fs.writeFileSync(path.join(repo, '.playbook', 'repo-index.json'), JSON.stringify(renamedIndex, null, 2));
    const renamedGraph = generateRepositoryGraph(renamedIndex, new Date('2026-01-01T00:00:00.000Z'));
    writeModuleContextDigests(repo, buildModuleContextDigests(repo, renamedIndex, renamedGraph, new Date('2026-01-01T00:00:00.000Z')));

    expect(readModuleContextDigest(repo, 'workouts')).toBeNull();
    expect(readModuleContextDigest(repo, 'auth')?.module.name).toBe('auth');
    expect(fs.readdirSync(contextDir).sort()).toEqual(['auth.json', 'notes.txt']);
  });
});
