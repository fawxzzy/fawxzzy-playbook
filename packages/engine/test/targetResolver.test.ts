import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveRepositoryTarget } from '../src/intelligence/targetResolver.js';

const createRepo = (name: string): string => fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));

const writeRepoIndex = (repo: string, payload: Record<string, unknown>): void => {
  const indexPath = path.join(repo, '.playbook', 'repo-index.json');
  fs.mkdirSync(path.dirname(indexPath), { recursive: true });
  fs.writeFileSync(indexPath, JSON.stringify(payload, null, 2));
};

describe('resolveRepositoryTarget', () => {
  it.each(['protected-doc.governance', 'release.version-governance'])('resolves active governance rule %s without an index entry', (id) => {
    const repo = createRepo('playbook-target-resolver-governance');
    writeRepoIndex(repo, { schemaVersion: '1.0', modules: [], rules: [] });
    expect(resolveRepositoryTarget(repo, `rule:${id.toUpperCase()}`)).toEqual({
      input: `rule:${id.toUpperCase()}`,
      kind: 'rule',
      selector: id,
      canonical: `rule:${id}`,
      matched: true
    });
    expect(resolveRepositoryTarget(repo, 'rule:missing.governance').kind).toBe('unknown');
  });

  it('resolves bare and explicit module targets for indexed feature modules', () => {
    const repo = createRepo('playbook-target-resolver-modules');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'modular-monolith',
      modules: [{ name: 'users', dependencies: [] }, { name: 'workouts', dependencies: ['users'] }],
      database: 'none',
      rules: ['PB001']
    });

    expect(resolveRepositoryTarget(repo, 'workouts')).toEqual({
      input: 'workouts',
      kind: 'module',
      selector: 'workouts',
      canonical: 'module:workouts',
      matched: true
    });

    expect(resolveRepositoryTarget(repo, 'module:workouts')).toEqual({
      input: 'module:workouts',
      kind: 'module',
      selector: 'workouts',
      canonical: 'module:workouts',
      matched: true
    });
  });

  it('resolves a module literally named architecture as that module, keeping architecture: for the reserved target', () => {
    const repo = createRepo('playbook-target-resolver-architecture-module');
    writeRepoIndex(repo, {
      schemaVersion: '1.0',
      framework: 'node',
      language: 'typescript',
      architecture: 'layered',
      modules: [{ name: 'architecture', dependencies: [] }, { name: 'auth', dependencies: ['architecture'] }],
      database: 'none',
      rules: []
    });

    expect(resolveRepositoryTarget(repo, 'architecture')).toEqual({
      input: 'architecture',
      kind: 'module',
      selector: 'architecture',
      canonical: 'module:architecture',
      matched: true
    });
    expect(resolveRepositoryTarget(repo, 'architecture:').kind).toBe('architecture');
  });

  it('resolves bare architecture to the reserved target when no module has that name', () => {
    const repo = createRepo('playbook-target-resolver-architecture-reserved');
    writeRepoIndex(repo, { schemaVersion: '1.0', modules: [{ name: 'auth', dependencies: [] }], rules: [] });

    expect(resolveRepositoryTarget(repo, 'architecture')).toEqual({
      input: 'architecture',
      kind: 'architecture',
      selector: 'architecture',
      canonical: 'architecture',
      matched: true
    });
  });
});
