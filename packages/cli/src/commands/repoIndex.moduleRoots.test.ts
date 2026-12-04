import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ExitCode } from '../lib/cliContract.js';
import { runIndex } from './repoIndex.js';
import { runQuery } from './query.js';
import { runDeps } from './deps.js';
import { runGraph } from './graph.js';

type ModuleRef = { module: string };

const createRepo = (name: string): string => fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));

const write = (repo: string, relativePath: string, content = ''): void => {
  const absolutePath = path.join(repo, ...relativePath.split('/'));
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, content);
};

const captureJson = async <T,>(invoke: () => Promise<number>): Promise<{ exitCode: number; payload: T }> => {
  const lines: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => void lines.push(parts.join(' ')));
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    const exitCode = await invoke();
    return { exitCode, payload: JSON.parse(lines.join('\n')) as T };
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
};

/** No package.json, no src/: modules live under ops/*, apps/* and packages/* (shaped like the ATLAS control plane). */
const createNonSrcRepo = (name: string): string => {
  const repo = createRepo(name);
  write(repo, '.playbookignore', 'packages/patches\n');
  write(repo, 'apps/twitch-extension/src/panel.mjs', "import { publish } from '../../../ops/events/bus.mjs';\n");
  write(repo, 'ops/events/bus.mjs', 'export const publish = () => 1;\n');
  write(repo, 'ops/events/bus.py', 'from ops.memory import store\n');
  write(repo, 'ops/memory/store.cjs', "module.exports = require('../events/bus.mjs');\n");
  write(repo, 'ops/doctor/run.mjs', "import '../memory/store.cjs';\n");
  write(repo, 'packages/patches/0001.patch', 'diff\n');
  write(repo, 'tests/doctor/test_doctor.py', '');
  write(repo, 'playbook.config.json', JSON.stringify({ index: { moduleRoots: ['apps/*', 'ops/*', 'packages/*'], testRoots: ['tests'] } }));
  return repo;
};

describe('index.moduleRoots through the CLI commands', () => {
  it('index -> query modules -> query impact -> deps -> graph impact <file> on a non-src repository', async () => {
    const repo = createNonSrcRepo('playbook-cli-module-roots');

    const index = await captureJson<{ modules: string[] }>(() => runIndex(repo, { format: 'json', quiet: false }));
    expect(index.exitCode).toBe(ExitCode.Success);
    expect(index.payload.modules).toEqual(['doctor', 'events', 'memory', 'twitch-extension']);

    const modules = await captureJson<{ result: unknown }>(() => runQuery(repo, ['modules'], { format: 'json', quiet: false }));
    expect(modules.payload.result).toEqual([
      { name: 'doctor', path: 'ops/doctor', dependencies: ['memory'] },
      { name: 'events', path: 'ops/events', dependencies: [] },
      { name: 'memory', path: 'ops/memory', dependencies: ['events'] },
      { name: 'twitch-extension', path: 'apps/twitch-extension', dependencies: ['events'] }
    ]);

    const tests = await captureJson<{ result: Array<{ module: string; tests_present: boolean }> }>(() =>
      runQuery(repo, ['tests'], { format: 'json', quiet: false })
    );
    expect(tests.payload.result.map((entry) => [entry.module, entry.tests_present])).toEqual([
      ['doctor', true],
      ['events', false],
      ['memory', false],
      ['twitch-extension', false]
    ]);

    const impact = await captureJson<{ module: unknown; impact: { directDependents: string[]; dependents: string[] } }>(() =>
      runQuery(repo, ['impact', 'events'], { format: 'json', quiet: false })
    );
    expect(impact.exitCode).toBe(ExitCode.Success);
    expect(impact.payload.module).toEqual({ name: 'events', path: 'ops/events', type: 'module' });
    expect(impact.payload.impact.directDependents).toEqual(['memory', 'twitch-extension']);
    expect(impact.payload.impact.dependents).toEqual(['doctor', 'memory', 'twitch-extension']);

    const deps = await captureJson<unknown>(() => runDeps(repo, ['doctor'], { format: 'json', quiet: false }));
    expect(deps.exitCode).toBe(ExitCode.Success);
    expect(deps.payload).toMatchObject({ module: 'doctor', dependencies: ['memory'] });

    const graph = await captureJson<{ target: unknown; dependents: ModuleRef[] }>(() =>
      runGraph(repo, { format: 'json', quiet: false, args: ['impact', 'ops/events/bus.py'] })
    );
    expect(graph.exitCode).toBe(ExitCode.Success);
    expect(graph.payload.target).toEqual({ input: 'ops/events/bus.py', resolvedAs: 'file', module: 'events', file: 'ops/events/bus.py' });
    expect(graph.payload.dependents.map((entry) => entry.module)).toEqual(['memory', 'twitch-extension', 'doctor']);
  });

  it('graph impact accepts a src/features/<name> file path in a modular-monolith repository', async () => {
    const repo = createRepo('playbook-cli-feature-file-impact');
    write(repo, 'package.json', '{}');
    write(repo, 'src/features/workouts/index.ts', "import { session } from '../../lib/session';\n");
    write(repo, 'src/lib/session.ts', 'export const session = 1;\n');

    expect((await captureJson<unknown>(() => runIndex(repo, { format: 'json', quiet: false }))).exitCode).toBe(ExitCode.Success);
    const graph = await captureJson<{ target: unknown; dependencies: ModuleRef[] }>(() =>
      runGraph(repo, { format: 'json', quiet: false, args: ['impact', 'src/features/workouts/index.ts', '--direction', 'dependencies'] })
    );

    expect(graph.exitCode).toBe(ExitCode.Success);
    expect(graph.payload.target).toMatchObject({ resolvedAs: 'file', module: 'workouts' });
    expect(graph.payload.dependencies.map((entry) => entry.module)).toEqual(['lib']);
  });
});
