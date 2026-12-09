import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateMermaidDeps } from '../src/diagrams/generateMermaid.js';
import { scanImportsForInternalDeps } from '../src/diagrams/scanImports.js';
import { scanRepoStructure } from '../src/diagrams/scanRepoStructure.js';
import { scanWorkspaceDeps } from '../src/diagrams/scanWorkspaceDeps.js';

const createRepo = (name: string): string => fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));

const writeJson = (target: string, value: object): void => {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(value, null, 2));
};

describe('diagram generation', () => {
  it('keeps dependency nodes and edges sorted deterministically', () => {
    const diagram = generateMermaidDeps(
      {
        workspaces: [
          { name: 'b', path: 'packages/b' },
          { name: 'a', path: 'packages/a' }
        ],
        edges: [
          { from: 'b', to: 'a' },
          { from: 'a', to: 'b' }
        ],
        source: 'workspace-manifests'
      },
      { maxNodes: 10, maxEdges: 10 }
    );

    expect(diagram.mermaid).toContain('a["a"]');
    expect(diagram.mermaid.indexOf('a["a"]')).toBeLessThan(diagram.mermaid.indexOf('b["b"]'));
    expect(diagram.mermaid.indexOf('a --> b')).toBeLessThan(diagram.mermaid.indexOf('b --> a'));
  });

  it('applies caps and emits warnings when graph is too large', () => {
    const diagram = generateMermaidDeps(
      {
        workspaces: [
          { name: 'a', path: 'packages/a' },
          { name: 'b', path: 'packages/b' },
          { name: 'c', path: 'packages/c' }
        ],
        edges: [
          { from: 'a', to: 'b' },
          { from: 'b', to: 'c' },
          { from: 'c', to: 'a' }
        ],
        source: 'workspace-manifests'
      },
      { maxNodes: 2, maxEdges: 1 }
    );

    expect(diagram.stats.cappedNodes).toBe(true);
    expect(diagram.stats.cappedEdges).toBe(true);
    expect(diagram.warnings.length).toBeGreaterThan(0);
  });

  it('respects exclusion rules in structure scan', () => {
    const repo = createRepo('playbook-diagram-structure');
    writeJson(path.join(repo, 'package.json'), { workspaces: ['packages/*', 'dist/*'] });
    writeJson(path.join(repo, 'packages/a/package.json'), { name: 'a' });
    writeJson(path.join(repo, 'dist/hidden/package.json'), { name: 'hidden' });

    const model = scanRepoStructure(repo, {
      includeDirs: ['packages', 'dist'],
      excludeGlobs: ['**/dist/**']
    });

    expect(model.topLevelDirs).toEqual(['packages']);
    expect(model.workspaces.map((workspace) => workspace.name)).toEqual(['a']);
  });

  it('skips .playbookignore paths in the structure scan and the workspace dependency scan', () => {
    const repo = createRepo('playbook-diagram-structure-ignore');
    writeJson(path.join(repo, 'package.json'), { workspaces: ['packages/*', 'tools/fixture'] });
    writeJson(path.join(repo, 'packages/a/package.json'), { name: 'a', dependencies: { b: 'workspace:*' } });
    writeJson(path.join(repo, 'packages/b/package.json'), { name: 'b' });
    writeJson(path.join(repo, 'tools/fixture/package.json'), { name: 'fixture' });
    fs.writeFileSync(path.join(repo, '.playbookignore'), 'packages/b/\ntools/\n');

    const structure = scanRepoStructure(repo, { includeDirs: ['packages', 'tools'], excludeGlobs: [] });
    const deps = scanWorkspaceDeps(repo, { excludeGlobs: [] });

    expect(structure.topLevelDirs).toEqual(['packages']);
    expect(structure.workspaces.map((workspace) => workspace.name)).toEqual(['a']);
    expect(deps.workspaces.map((workspace) => workspace.name)).toEqual(['a']);
    expect(deps.edges).toEqual([]);
  });

  it('parses workspace dependencies from manifests', () => {
    const repo = createRepo('playbook-diagram-deps');
    writeJson(path.join(repo, 'package.json'), { workspaces: ['packages/*'] });
    writeJson(path.join(repo, 'packages/a/package.json'), {
      name: '@scope/a',
      dependencies: { '@scope/b': 'workspace:*' }
    });
    writeJson(path.join(repo, 'packages/b/package.json'), { name: '@scope/b' });

    const model = scanWorkspaceDeps(repo);

    expect(model.workspaces.map((workspace) => workspace.name)).toEqual(['@scope/a', '@scope/b']);
    expect(model.edges).toEqual([{ from: '@scope/a', to: '@scope/b' }]);
  });

  // pnpm-workspace.yaml used to be read as "every `- ` line in the file": other lists (onlyBuiltDependencies) became
  // workspace patterns, `!` exclusions were added as patterns, inline lists and quoted values with a trailing
  // comment were lost, and a glob with no `*` (`packages/{a,b}`) was treated as a literal folder.
  it('reads only the packages list of pnpm-workspace.yaml, with exclusions, comments and brace globs', () => {
    const repo = createRepo('playbook-diagram-pnpm-yaml');
    writeJson(path.join(repo, 'package.json'), { name: 'root' });
    fs.writeFileSync(
      path.join(repo, 'pnpm-workspace.yaml'),
      [
        '# workspace',
        'packages:',
        "  - 'packages/*' # all packages",
        '  - "!packages/legacy"',
        '',
        '  - tools/{lint,fmt}',
        'onlyBuiltDependencies:',
        '  - esbuild',
        ''
      ].join('\r\n')
    );
    writeJson(path.join(repo, 'packages/a/package.json'), { name: 'a' });
    writeJson(path.join(repo, 'packages/legacy/package.json'), { name: 'legacy' });
    writeJson(path.join(repo, 'tools/lint/package.json'), { name: 'lint' });
    writeJson(path.join(repo, 'tools/fmt/package.json'), { name: 'fmt' });
    writeJson(path.join(repo, 'esbuild/package.json'), { name: 'not-a-workspace' });

    expect(scanWorkspaceDeps(repo).workspaces.map((workspace) => workspace.name)).toEqual(['a', 'fmt', 'lint']);
  });

  it('reads an inline pnpm-workspace.yaml packages list and package.json exclusions', () => {
    const repo = createRepo('playbook-diagram-pnpm-inline');
    writeJson(path.join(repo, 'package.json'), { workspaces: ['apps/*', '!apps/old'] });
    fs.writeFileSync(path.join(repo, 'pnpm-workspace.yaml'), "packages: ['packages/*', \"libs/core\"] # inline\n");
    writeJson(path.join(repo, 'apps/web/package.json'), { name: 'web' });
    writeJson(path.join(repo, 'apps/old/package.json'), { name: 'old' });
    writeJson(path.join(repo, 'packages/a/package.json'), { name: 'a' });
    writeJson(path.join(repo, 'libs/core/package.json'), { name: 'core' });

    expect(scanWorkspaceDeps(repo).workspaces.map((workspace) => workspace.name)).toEqual(['a', 'core', 'web']);
  });

  it('expands nested, recursive and partial-segment workspace globs', () => {
    const repo = createRepo('playbook-diagram-workspace-globs');
    writeJson(path.join(repo, 'package.json'), { workspaces: ['apps/*/*', 'packages/**', 'plugins/plugin-*'] });
    writeJson(path.join(repo, 'apps/web/site/package.json'), { name: 'site' });
    writeJson(path.join(repo, 'apps/web/package.json'), { name: 'web-shell' });
    writeJson(path.join(repo, 'packages/core/package.json'), { name: 'core' });
    writeJson(path.join(repo, 'packages/tools/lint/package.json'), { name: 'lint' });
    writeJson(path.join(repo, 'packages/core/node_modules/dep/package.json'), { name: 'dep' });
    writeJson(path.join(repo, 'packages/core/dist/package.json'), { name: 'core-dist' });
    writeJson(path.join(repo, 'plugins/plugin-a/package.json'), { name: 'plugin-a' });
    writeJson(path.join(repo, 'plugins/other/package.json'), { name: 'other' });

    const model = scanWorkspaceDeps(repo);

    expect(model.workspaces).toEqual([
      { name: 'core', path: 'packages/core' },
      { name: 'lint', path: 'packages/tools/lint' },
      { name: 'plugin-a', path: 'plugins/plugin-a' },
      { name: 'site', path: 'apps/web/site' }
    ]);
  });

  // Exclude globs written with `./`, a leading `/` or backslashes used to never match the POSIX relative paths.
  it.each([['./dist/**'], ['/dist/**'], ['dist\\**']])('normalises the exclude glob %s in the structure and workspace scans', (glob) => {
    const repo = createRepo('playbook-diagram-normalise');
    writeJson(path.join(repo, 'package.json'), { workspaces: ['packages/*', 'dist/*'] });
    writeJson(path.join(repo, 'packages/a/package.json'), { name: 'a' });
    writeJson(path.join(repo, 'dist/hidden/package.json'), { name: 'hidden' });

    const structure = scanRepoStructure(repo, { includeDirs: ['packages', 'dist'], excludeGlobs: [glob] });
    const deps = scanWorkspaceDeps(repo, { excludeGlobs: [glob] });

    expect(structure.topLevelDirs).toEqual(['packages']);
    expect(structure.workspaces.map((workspace) => workspace.name)).toEqual(['a']);
    expect(deps.workspaces.map((workspace) => workspace.name)).toEqual(['a']);
  });

  it('skips .playbookignore paths in the import fallback scan', () => {
    const repo = createRepo('playbook-diagram-imports-ignore');
    fs.mkdirSync(path.join(repo, 'packages/a/src/generated'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'packages/a/src/generated/client.ts'), "import { b } from 'b';\n");
    fs.writeFileSync(path.join(repo, '.playbookignore'), 'packages/a/src/generated/\n');
    const workspaces = [
      { name: 'a', path: 'packages/a' },
      { name: 'b', path: 'packages/b' }
    ];

    expect(scanImportsForInternalDeps(repo, workspaces, { excludeGlobs: [] })).toEqual([]);
  });

  it('normalises exclude globs in the import fallback scan', () => {
    const repo = createRepo('playbook-diagram-imports');
    fs.mkdirSync(path.join(repo, 'packages/a/src/generated'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'packages/a/src/generated/client.ts'), "import { b } from 'b';\n");
    const workspaces = [
      { name: 'a', path: 'packages/a' },
      { name: 'b', path: 'packages/b' }
    ];

    expect(scanImportsForInternalDeps(repo, workspaces, { excludeGlobs: [] })).toEqual([{ from: 'a', to: 'b' }]);
    expect(scanImportsForInternalDeps(repo, workspaces, { excludeGlobs: ['./packages/a/src/generated/**'] })).toEqual([]);
    expect(scanImportsForInternalDeps(repo, workspaces, { excludeGlobs: ['packages\\a\\src\\generated\\**'] })).toEqual([]);
  });
});
