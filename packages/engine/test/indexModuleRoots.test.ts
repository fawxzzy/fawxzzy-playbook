import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { generateRepositoryIndex } from '../src/indexer/repoIndexer.js';
import { expandRootGlobs, normalizeRootGlob, readIndexRootsConfig, resolveConfiguredModuleRoots } from '../src/indexer/moduleRoots.js';
import { listIndexedPathModules, resolveIndexedModulePath, resolveIndexedModuleRoots } from '../src/indexer/modulePath.js';
import { generateRepositoryGraph, REPOSITORY_GRAPH_RELATIVE_PATH } from '../src/graph/repoGraph.js';
import { readChangedFilesGraphImpact, readGraphImpact, resolveOwningModule } from '../src/graph/graphImpact.js';
import { buildModuleContextDigests } from '../src/context/moduleContext.js';
import { resolveDiffAskContext } from '../src/ask/diffContext.js';
import { analyzePullRequest } from '../src/pr/analyzePr.js';

const createRepo = (name: string): string => fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));

const write = (repo: string, relativePath: string, content = ''): void => {
  const absolutePath = path.join(repo, ...relativePath.split('/'));
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, content);
};

const writeConfig = (repo: string, config: unknown): void => write(repo, 'playbook.config.json', JSON.stringify(config, null, 2));

const writeArtifacts = (repo: string): ReturnType<typeof generateRepositoryIndex> => {
  const index = generateRepositoryIndex(repo);
  write(repo, '.playbook/repo-index.json', JSON.stringify(index, null, 2));
  write(repo, REPOSITORY_GRAPH_RELATIVE_PATH, JSON.stringify(generateRepositoryGraph(index, new Date('2026-01-01T00:00:00.000Z')), null, 2));
  return index;
};

const runGit = (repo: string, args: string[]): string =>
  execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const commitAll = (repo: string): void => {
  runGit(repo, ['init']);
  runGit(repo, ['config', 'user.email', 'bot@example.com']);
  runGit(repo, ['config', 'user.name', 'Playbook Bot']);
  runGit(repo, ['checkout', '-b', 'main']);
  runGit(repo, ['add', '.']);
  runGit(repo, ['commit', '-m', 'initial']);
};

/**
 * A repository shaped like ATLAS: no root package.json, no src/, code spread over ops/*, apps/* and
 * packages/*, mostly Python with a few .mjs/.cjs files, a flat tests/ folder, data folders that must
 * stay out of the index, node_modules and dot folders inside module roots.
 */
const createAtlasShapedRepo = (name: string): string => {
  const repo = createRepo(name);
  write(repo, 'README.md', '# control plane\n');
  write(repo, '.playbookignore', 'packages/patches\n');
  write(repo, 'apps/twitch-extension/src/panel.mjs', "import { publish } from '../../../ops/events/bus.mjs';\nexport const panel = publish;\n");
  write(repo, 'apps/twitch-extension/node_modules/left-pad/index.js', "module.exports = require('../../../../ops/memory/store.cjs');\n");
  write(repo, 'ops/events/bus.mjs', 'export const publish = () => 1;\n');
  write(repo, 'ops/events/bus.py', 'from ops.memory import store\n');
  write(repo, 'ops/memory/store.cjs', "const bus = require('../events/bus.mjs');\nmodule.exports = { bus };\n");
  write(repo, 'ops/memory/tests/test_store.py', 'def test_store():\n    assert True\n');
  write(repo, 'ops/doctor/run.mjs', "import '../memory/store.cjs';\nimport chalk from 'chalk';\nimport { x } from '@/alias';\n");
  write(repo, 'ops/doctor/doctor.py', 'import ops.events.bus\nfrom ..memory import store\n');
  write(repo, 'ops/.cache/leak.mjs', "import '../events/bus.mjs';\n");
  write(repo, 'ops/_atlas.py', 'print(1)\n');
  write(repo, 'packages/atlas-contracts/index.mjs', "export { publish } from '../../ops/events/bus.mjs';\n");
  write(repo, 'packages/patches/0001.patch', 'diff\n');
  write(repo, 'tests/test_atlas_events.py', 'def test_events():\n    assert True\n');
  write(repo, 'tests/doctor/test_doctor.py', 'def test_doctor():\n    assert True\n');
  write(repo, 'docs/ops.md', '# ops notes\n');
  writeConfig(repo, {
    index: {
      moduleRoots: ['apps/*', 'ops/*', 'packages/*'],
      testRoots: ['tests']
    }
  });
  return repo;
};

describe('index.moduleRoots config validation', () => {
  it('normalizes separators, leading ./ and trailing slashes', () => {
    expect(normalizeRootGlob('moduleRoots', '.\\ops\\*\\')).toBe('ops/*');
    expect(normalizeRootGlob('moduleRoots', './apps//*/')).toBe('apps/*');
  });

  it.each([
    ['**/src', '"**" is not supported'],
    ['ops/**', '"**" is not supported'],
    ['../outside', '".." segments are not allowed'],
    ['ops/./x', '"." and ".." segments are not allowed'],
    ['/abs/path', 'absolute paths are not allowed'],
    ['C:/repo/ops', 'absolute paths are not allowed'],
    ['.', 'the repository root cannot be a root'],
    ['', 'the repository root cannot be a root'],
    ['!ops/*', 'negated globs are not supported'],
    [42, 'expected a string']
  ])('rejects %j', (entry, message) => {
    expect(() => normalizeRootGlob('moduleRoots', entry)).toThrow(message);
  });

  it('rejects non-array lists and non-object index config with a clear error', () => {
    const repo = createRepo('playbook-module-roots-invalid');
    writeConfig(repo, { index: { moduleRoots: 'ops/*' } });
    expect(() => readIndexRootsConfig(repo)).toThrow('playbook index: index.moduleRoots must be an array');
    expect(() => generateRepositoryIndex(repo)).toThrow('playbook index: index.moduleRoots must be an array');

    writeConfig(repo, { index: ['ops/*'] });
    expect(() => readIndexRootsConfig(repo)).toThrow('"index" in playbook.config.json must be an object');
  });

  it('treats an absent key, an empty index object and empty lists as not configured', () => {
    const repo = createRepo('playbook-module-roots-absent');
    expect(readIndexRootsConfig(repo)).toEqual({ moduleRoots: [], testRoots: [] });
    writeConfig(repo, { index: {} });
    expect(readIndexRootsConfig(repo)).toEqual({ moduleRoots: [], testRoots: [] });
    writeConfig(repo, { index: { moduleRoots: [], testRoots: [] } });
    expect(readIndexRootsConfig(repo)).toEqual({ moduleRoots: [], testRoots: [] });
  });
});

describe('module root glob expansion', () => {
  it('matches only directories, skips dot folders and node_modules for wildcards, and honors .playbookignore', () => {
    const repo = createAtlasShapedRepo('playbook-module-roots-expand');
    write(repo, 'ops/node_modules/pkg/index.js');

    expect(expandRootGlobs(repo, ['ops/*', 'packages/*', 'missing/*'])).toEqual([
      'ops/doctor',
      'ops/events',
      'ops/memory',
      'packages/atlas-contracts'
    ]);
    // An explicit literal segment may still name a dot folder.
    expect(expandRootGlobs(repo, ['ops/.cache'])).toEqual(['ops/.cache']);
  });

  it('names colliding folders by their full repo-relative path and everything else by folder name', () => {
    const repo = createRepo('playbook-module-roots-collision');
    write(repo, 'apps/memory/index.mjs');
    write(repo, 'ops/memory/index.mjs');
    write(repo, 'ops/events/index.mjs');

    expect(resolveConfiguredModuleRoots(repo, ['apps/*', 'ops/*'])).toEqual([
      { name: 'apps/memory', path: 'apps/memory' },
      { name: 'events', path: 'ops/events' },
      { name: 'ops/memory', path: 'ops/memory' }
    ]);
  });
});

describe('generateRepositoryIndex with index.moduleRoots (ATLAS-shaped repository)', () => {
  it('indexes configured folders as modules with relative import/require edges and test mapping', () => {
    const repo = createAtlasShapedRepo('playbook-module-roots-atlas');
    const index = generateRepositoryIndex(repo);

    expect(index.modules).toEqual([
      { name: 'atlas-contracts', path: 'packages/atlas-contracts', dependencies: ['events'] },
      { name: 'doctor', path: 'ops/doctor', dependencies: ['memory'] },
      { name: 'events', path: 'ops/events', dependencies: [] },
      { name: 'memory', path: 'ops/memory', dependencies: ['events'] },
      { name: 'twitch-extension', path: 'apps/twitch-extension', dependencies: ['events'] }
    ]);
    expect(index.tests).toEqual([
      { module: 'atlas-contracts', tests_present: false, coverage_estimate: 'unknown' },
      { module: 'doctor', tests_present: true, coverage_estimate: 'unknown' },
      { module: 'events', tests_present: false, coverage_estimate: 'unknown' },
      { module: 'memory', tests_present: true, coverage_estimate: 'unknown' },
      { module: 'twitch-extension', tests_present: false, coverage_estimate: 'unknown' }
    ]);
    expect(index.workspace).toEqual([]);
  });

  it('is deterministic across runs', () => {
    const repo = createAtlasShapedRepo('playbook-module-roots-deterministic');
    expect(JSON.stringify(generateRepositoryIndex(repo))).toBe(JSON.stringify(generateRepositoryIndex(repo)));
  });

  it('gives a file to the longest (nested) module root and excludes nested roots from the parent', () => {
    const repo = createRepo('playbook-module-roots-nested');
    write(repo, 'ops/router.mjs', "import { store } from './memory/store.mjs';\nexport const route = store;\n");
    write(repo, 'ops/memory/store.mjs', "import { route } from '../router.mjs';\nexport const store = route;\n");
    writeConfig(repo, { index: { moduleRoots: ['ops', 'ops/*'] } });

    expect(generateRepositoryIndex(repo).modules).toEqual([
      { name: 'memory', path: 'ops/memory', dependencies: ['ops'] },
      { name: 'ops', path: 'ops', dependencies: ['memory'] }
    ]);
  });

  it('feeds deps, query-impact module paths, module digests and file-path graph impact', () => {
    const repo = createAtlasShapedRepo('playbook-module-roots-consumers');
    const index = writeArtifacts(repo);

    expect(resolveIndexedModulePath(repo, index, 'memory')).toBe('ops/memory');
    expect(resolveIndexedModuleRoots(repo, index)).toMatchObject({ memory: 'ops/memory', 'twitch-extension': 'apps/twitch-extension' });

    const impact = readGraphImpact(repo, 'ops/events/bus.mjs', { direction: 'dependents' });
    expect(impact.target).toEqual({ input: 'ops/events/bus.mjs', resolvedAs: 'file', module: 'events', file: 'ops/events/bus.mjs' });
    expect(impact.dependents?.map((entry) => entry.module)).toEqual(['atlas-contracts', 'memory', 'twitch-extension', 'doctor']);

    const changed = readChangedFilesGraphImpact(repo, ['ops/memory/store.cjs', 'README.md']);
    expect(changed).toMatchObject({
      available: true,
      totals: { changedModules: 1, unmappedFiles: 1 },
      affectedModules: ['doctor', 'memory']
    });
    expect(changed.available && changed.changedModules.map((entry) => entry.module)).toEqual(['memory']);

    const digests = buildModuleContextDigests(repo, index, generateRepositoryGraph(index), new Date('2026-01-01T00:00:00.000Z'));
    const memoryDigest = digests.find((digest) => digest.module.name === 'memory');
    expect(memoryDigest?.module.path).toBe('ops/memory');
    expect(memoryDigest?.files.count).toBe(2);
  });
});

describe('index.moduleRoots absent: unchanged behavior', () => {
  const createSrcRepo = (name: string): string => {
    const repo = createRepo(name);
    write(repo, 'tsconfig.json', '{}');
    // The require() call is deliberately not an edge in default mode (only index.moduleRoots parses require).
    write(repo, 'src/api/index.ts', "import { card } from '../ui/card';\nconst legacy = require('../legacy/old');\nexport const api = card;\n");
    write(repo, 'src/legacy/old.js', 'module.exports = 1;\n');
    write(repo, 'src/ui/card.ts', 'export const card = 1;\n');
    write(repo, 'spec/ui/card.spec.ts', '');
    return repo;
  };

  it('produces byte-identical output with no key, an empty index object and empty lists, and adds no path fields', () => {
    const repo = createSrcRepo('playbook-module-roots-default');
    const baseline = JSON.stringify(generateRepositoryIndex(repo));
    expect(JSON.parse(baseline).modules).toEqual([
      { name: 'api', dependencies: ['ui'] },
      { name: 'legacy', dependencies: [] },
      { name: 'ui', dependencies: [] }
    ]);

    writeConfig(repo, { index: {} });
    expect(JSON.stringify(generateRepositoryIndex(repo))).toBe(baseline);
    writeConfig(repo, { index: { moduleRoots: [], testRoots: [] } });
    expect(JSON.stringify(generateRepositoryIndex(repo))).toBe(baseline);
  });

  it('maps opt-in testRoots onto src modules without changing module detection', () => {
    const repo = createSrcRepo('playbook-module-roots-src-test-roots');
    expect(generateRepositoryIndex(repo).tests.map((entry) => [entry.module, entry.tests_present])).toEqual([
      ['api', false],
      ['legacy', false],
      ['ui', false]
    ]);

    writeConfig(repo, { index: { testRoots: ['spec'] } });
    const index = generateRepositoryIndex(repo);
    expect(index.modules.map((entry) => entry.name)).toEqual(['api', 'legacy', 'ui']);
    expect(index.modules.some((entry) => 'path' in entry)).toBe(false);
    expect(index.tests.map((entry) => [entry.module, entry.tests_present])).toEqual([
      ['api', false],
      ['legacy', false],
      ['ui', true]
    ]);
  });
});

// The diff-context cases run real git commands, which take several seconds each on Windows runners.
describe('src/features file paths (graph impact, ask --diff-context)', { timeout: 120_000 }, () => {
  const createFeatureRepo = (name: string): string => {
    const repo = createRepo(name);
    write(repo, 'tsconfig.json', '{}');
    write(repo, 'src/features/workouts/index.ts', "import { session } from '../../lib/session';\nexport const workouts = session;\n");
    write(repo, 'src/lib/session.ts', 'export const session = 1;\n');
    return repo;
  };

  it('resolves a src/features/<name> file path in graph impact', () => {
    const repo = createFeatureRepo('playbook-module-roots-feature-impact');
    writeArtifacts(repo);

    const impact = readGraphImpact(repo, 'src/features/workouts/index.ts', { direction: 'dependencies' });
    expect(impact.target).toMatchObject({ resolvedAs: 'file', module: 'workouts' });
    expect(impact.dependencies?.map((entry) => entry.module)).toEqual(['lib']);
  });

  it('maps changed src/features files to their module in ask --diff-context', () => {
    const repo = createFeatureRepo('playbook-module-roots-feature-diff');
    writeArtifacts(repo);
    commitAll(repo);
    write(repo, 'src/features/workouts/index.ts', 'export const workouts = 2;\n');

    expect(resolveDiffAskContext(repo, { baseRef: 'main' }).affectedModules).toEqual(['workouts']);
  });

  it('maps changed files under index.moduleRoots folders in ask --diff-context', () => {
    const repo = createAtlasShapedRepo('playbook-module-roots-atlas-diff');
    writeArtifacts(repo);
    commitAll(repo);
    write(repo, 'ops/memory/store.cjs', 'module.exports = {};\n');
    write(repo, 'ops/_atlas.py', 'print(2)\n');

    const context = resolveDiffAskContext(repo, { baseRef: 'main' });
    expect(context.affectedModules).toEqual(['memory']);
    expect(context.impact).toEqual([{ module: 'memory', directDependents: ['doctor'], dependents: ['doctor'] }]);
  });
});

describe('exclusive module roots (index.moduleRoots modules skip the implicit src/<name> root)', () => {
  it('does not let src/<name> claim files for a module that carries an indexed path', () => {
    const names = ['memory', 'doctor'];
    const roots = { memory: 'ops/memory', doctor: 'ops/doctor' };

    // Default mode (no exclusive set): the historical src/<name> fallback still applies.
    expect(resolveOwningModule(names, 'src/memory/legacy.ts', roots)).toBe('memory');
    // moduleRoots mode: only the indexed folder owns files.
    expect(resolveOwningModule(names, 'src/memory/legacy.ts', roots, new Set(names))).toBeUndefined();
    expect(resolveOwningModule(names, 'ops/memory/store.cjs', roots, new Set(names))).toBe('memory');
  });

  it('lists only index entries with their own path, so default-mode indexes yield an empty set', () => {
    expect(listIndexedPathModules({ modules: [{ name: 'auth', dependencies: [] }] as never })).toEqual(new Set());
    expect(
      listIndexedPathModules({
        modules: [
          { name: 'memory', dependencies: [], path: 'ops/memory' },
          { name: 'auth', dependencies: [] }
        ] as never
      })
    ).toEqual(new Set(['memory']));
  });

  it('leaves src/<name> files unmapped in graph impact and changed-file impact for moduleRoots repositories', () => {
    const repo = createAtlasShapedRepo('playbook-module-roots-exclusive');
    write(repo, 'src/memory/legacy.ts', 'export const legacy = 1;\n');
    writeArtifacts(repo);

    expect(() => readGraphImpact(repo, 'src/memory/legacy.ts')).toThrow(/unknown target/);
    expect(readGraphImpact(repo, 'ops/memory/store.cjs').target).toMatchObject({ resolvedAs: 'file', module: 'memory' });
    expect(readChangedFilesGraphImpact(repo, ['src/memory/legacy.ts', 'ops/memory/store.cjs'])).toMatchObject({
      available: true,
      totals: { changedModules: 1, unmappedFiles: 1 }
    });
  });
});

// analyze-pr runs real git commands, which take several seconds each on Windows runners.
describe('analyze-pr module risk findings point at the module file', { timeout: 120_000 }, () => {
  it('attaches the changed src/features/<name> file to the module risk finding', () => {
    const repo = createRepo('playbook-module-roots-analyze-pr-features');
    write(repo, 'tsconfig.json', '{}');
    write(repo, 'src/features/auth/session.ts', 'export const session = 1;\n');
    write(repo, 'src/features/billing/index.ts', "import { session } from '../auth/session';\nexport const billing = session;\n");
    write(repo, 'src/features/reports/index.ts', "import { session } from '../auth/session';\nexport const reports = session;\n");
    writeArtifacts(repo);
    commitAll(repo);
    write(repo, 'src/features/auth/session.ts', 'export const session = 2;\n');

    const analysis = analyzePullRequest(repo, { baseRef: 'main' });
    const authRisk = analysis.findings.find(
      (finding) => finding.ruleId === 'playbook.pr.risk.module' && finding.message.includes('"auth"')
    );
    expect(authRisk).toMatchObject({ file: 'src/features/auth/session.ts' });
  });

  it('attaches the changed index.moduleRoots file to the module risk finding', () => {
    const repo = createAtlasShapedRepo('playbook-module-roots-analyze-pr-roots');
    writeArtifacts(repo);
    commitAll(repo);
    write(repo, 'ops/events/bus.mjs', 'export const publish = () => 2;\n');

    const analysis = analyzePullRequest(repo, { baseRef: 'main' });
    const eventsRisk = analysis.findings.find(
      (finding) => finding.ruleId === 'playbook.pr.risk.module' && finding.message.includes('"events"')
    );
    expect(eventsRisk).toMatchObject({ file: 'ops/events/bus.mjs' });
  });
});
