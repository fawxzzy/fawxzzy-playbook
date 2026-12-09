import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { runIndex } from './repoIndex.js';

vi.mock('@zachariahredfield/playbook-engine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@zachariahredfield/playbook-engine')>();
  return {
    ...actual,
    buildModuleDigestsArtifact: () => {
      throw new Error('digest build failed');
    }
  };
});

const createRepo = (name: string): string => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({}, null, 2));
  fs.mkdirSync(path.join(repo, 'src', 'features', 'auth'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'features', 'auth', 'index.ts'), 'export const auth = true;\n');
  return repo;
};

describe('runIndex partial failure', () => {
  it('restores the previous index and graph and writes no digests when digest building fails', async () => {
    const repo = createRepo('playbook-cli-index-partial-restore');
    const indexPath = path.join(repo, '.playbook', 'repo-index.json');
    const graphPath = path.join(repo, '.playbook', 'repo-graph.json');
    fs.mkdirSync(path.dirname(indexPath), { recursive: true });
    fs.writeFileSync(indexPath, '{"previous":"index"}\n');
    fs.writeFileSync(graphPath, '{"previous":"graph"}\n');

    await expect(runIndex(repo, { format: 'json', quiet: false })).rejects.toThrow('digest build failed');

    expect(fs.readFileSync(indexPath, 'utf8')).toBe('{"previous":"index"}\n');
    expect(fs.readFileSync(graphPath, 'utf8')).toBe('{"previous":"graph"}\n');
    expect(fs.existsSync(path.join(repo, '.playbook', 'context', 'modules'))).toBe(false);
    expect(fs.existsSync(path.join(repo, '.playbook', 'module-digests.json'))).toBe(false);
  });

  it('removes a freshly written index and graph when there was no previous index', async () => {
    const repo = createRepo('playbook-cli-index-partial-remove');

    await expect(runIndex(repo, { format: 'json', quiet: false })).rejects.toThrow('digest build failed');

    expect(fs.existsSync(path.join(repo, '.playbook', 'repo-index.json'))).toBe(false);
    expect(fs.existsSync(path.join(repo, '.playbook', 'repo-graph.json'))).toBe(false);
    expect(fs.existsSync(path.join(repo, '.playbook', 'context', 'modules'))).toBe(false);
  });
});
