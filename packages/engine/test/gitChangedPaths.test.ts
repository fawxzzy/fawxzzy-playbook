import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getChangedFiles, getWorkingTreeChangedFiles } from '../src/git/diff.js';
import { readChangedFiles } from '../src/release/index.js';

const createdRepos: string[] = [];

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

const write = (repoRoot: string, relativePath: string, value: string): void => {
  const absolutePath = path.join(repoRoot, relativePath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, value);
};

// core.quotepath=true is git's default: without -z, non-ASCII paths come back as "src/caf\303\251.ts" (quoted).
const createRepo = (): { repoRoot: string; baseSha: string } => {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-git-paths-'));
  createdRepos.push(repoRoot);
  git(repoRoot, 'init');
  git(repoRoot, 'config', 'user.email', 'playbook@example.com');
  git(repoRoot, 'config', 'user.name', 'Playbook');
  git(repoRoot, 'config', 'core.quotepath', 'true');
  git(repoRoot, 'config', 'core.autocrlf', 'false');
  write(repoRoot, 'README.md', '# fixture\n');
  write(repoRoot, 'src/old name.ts', 'export const renamed = "a long enough body to keep rename detection stable";\n');
  git(repoRoot, 'add', '.');
  git(repoRoot, 'commit', '-m', 'base');
  return { repoRoot, baseSha: git(repoRoot, 'rev-parse', 'HEAD') };
};

afterEach(() => {
  for (const repoRoot of createdRepos.splice(0, createdRepos.length)) {
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});

describe('changed path parsing', () => {
  it('returns non-ASCII and space-containing committed paths verbatim', () => {
    const { repoRoot, baseSha } = createRepo();
    write(repoRoot, 'src/café.ts', 'export const cafe = 1;\n');
    write(repoRoot, 'src/my file.ts', 'export const spaced = 1;\n');
    git(repoRoot, 'add', '.');
    git(repoRoot, 'commit', '-m', 'add paths');

    expect(getChangedFiles(repoRoot, baseSha).sort()).toEqual(['src/café.ts', 'src/my file.ts']);
  });

  it('returns non-ASCII staged, unstaged and untracked paths verbatim', () => {
    const { repoRoot, baseSha } = createRepo();
    write(repoRoot, 'docs/ünïcode staged.md', 'staged\n');
    git(repoRoot, 'add', 'docs/ünïcode staged.md');
    write(repoRoot, 'notes/naïve.md', 'untracked\n');

    expect(getWorkingTreeChangedFiles(repoRoot, baseSha)).toEqual(['docs/ünïcode staged.md', 'notes/naïve.md']);
  });

  it('keeps release changed-file paths with spaces, non-ASCII characters and renames intact', () => {
    const { repoRoot, baseSha } = createRepo();
    write(repoRoot, 'src/café.ts', 'export const cafe = 1;\n');
    write(repoRoot, 'src/my file.ts', 'export const spaced = 1;\n');
    git(repoRoot, 'mv', 'src/old name.ts', 'src/new name.ts');
    git(repoRoot, 'add', '.');

    const changed = readChangedFiles(repoRoot, baseSha);

    expect(changed.map((file) => file.path)).toEqual(['src/café.ts', 'src/my file.ts', 'src/new name.ts']);
    expect(changed.map((file) => file.status.charAt(0))).toEqual(['A', 'A', 'R']);
  });
});
