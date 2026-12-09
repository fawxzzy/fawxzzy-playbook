import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { createNodeContext } from './index.js';

const repos: string[] = [];
const git = (repo: string, args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();

afterEach(() => {
  for (const repo of repos.splice(0)) fs.rmSync(repo, { recursive: true, force: true });
});

// Without -z, git quotes non-ASCII paths ("src/caf\303\251.ts"), so changed-file rules never matched them.
describe('createNodeContext getChangedFiles', () => {
  it('returns non-ASCII and space-containing paths exactly as committed', () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-node-diff-'));
    repos.push(repo);
    git(repo, ['init', '-q']);
    git(repo, ['config', 'user.email', 'playbook@example.com']);
    git(repo, ['config', 'user.name', 'Playbook Test']);
    fs.writeFileSync(path.join(repo, 'README.md'), '# seed\n');
    git(repo, ['add', '.']);
    git(repo, ['commit', '-q', '-m', 'seed']);
    const base = git(repo, ['rev-parse', 'HEAD']);
    fs.mkdirSync(path.join(repo, 'src'));
    fs.writeFileSync(path.join(repo, 'src', 'café.ts'), 'export {};\n');
    fs.writeFileSync(path.join(repo, 'src', 'my file.ts'), 'export {};\n');
    git(repo, ['add', '.']);
    git(repo, ['commit', '-q', '-m', 'change']);

    expect(createNodeContext({ cwd: repo }).getChangedFiles(base).sort()).toEqual(['src/café.ts', 'src/my file.ts']);
  });
});
