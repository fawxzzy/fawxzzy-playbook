import { execFileSync } from 'node:child_process';
import { toPosixPath } from '../util/paths.js';
import { SUBPROCESS_MAX_BUFFER } from '../util/subprocess.js';

// Path lists are read NUL-separated (-z): without it git quotes non-ASCII paths ("src/caf\303\251.ts") under the
// default core.quotepath, and those quoted names miss every glob a verify rule checks.
const runGitPaths = (repoRoot: string, [subcommand, ...args]: [string, ...string[]]): string[] => {
  const output = execFileSync('git', [subcommand, '-z', ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: SUBPROCESS_MAX_BUFFER
  });

  return output
    .split('\0')
    .filter((entry) => entry.length > 0)
    .map(toPosixPath);
};

const uniqueSorted = (values: string[]): string[] => Array.from(new Set(values)).sort((a, b) => a.localeCompare(b));

export const getChangedFiles = (repoRoot: string, baseSha: string, headRef = 'HEAD'): string[] => {
  return runGitPaths(repoRoot, ['diff', '--name-only', `${baseSha}..${headRef}`]);
};

export type ChangedFileStatus = {
  status: 'A' | 'M' | 'D' | 'R';
  path: string;
  oldPath?: string;
};

/**
 * Same `base..head` range as `getChangedFiles`, but keeps the git status so callers can tell
 * added files from modified, deleted and renamed ones. Uses `-z` so paths are never quoted.
 * Copies are reported as additions; type changes and unmerged entries as modifications.
 */
export const getChangedFileStatuses = (repoRoot: string, baseSha: string, headRef = 'HEAD'): ChangedFileStatus[] => {
  const output = execFileSync('git', ['diff', '--name-status', '-z', '-M', `${baseSha}..${headRef}`], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: SUBPROCESS_MAX_BUFFER
  });

  const tokens = output.split('\0');
  const changes: ChangedFileStatus[] = [];
  for (let index = 0; index < tokens.length; ) {
    const code = tokens[index++];
    if (!code) continue;
    const letter = code.charAt(0);
    if (letter === 'R' || letter === 'C') {
      const oldPath = toPosixPath(tokens[index++] ?? '');
      const newPath = toPosixPath(tokens[index++] ?? '');
      changes.push(letter === 'R' ? { status: 'R', path: newPath, oldPath } : { status: 'A', path: newPath });
      continue;
    }
    const filePath = toPosixPath(tokens[index++] ?? '');
    if (!filePath) continue;
    changes.push({ status: letter === 'A' ? 'A' : letter === 'D' ? 'D' : 'M', path: filePath });
  }

  return changes.sort((a, b) => a.path.localeCompare(b.path));
};

export const getWorkingTreeChangedFiles =(repoRoot: string, baseSha: string): string[] => {
  const committedFromBase = getChangedFiles(repoRoot, baseSha, 'HEAD');
  const staged = runGitPaths(repoRoot, ['diff', '--name-only', '--cached']);
  const unstaged = runGitPaths(repoRoot, ['diff', '--name-only']);
  const untracked = runGitPaths(repoRoot, ['ls-files', '--others', '--exclude-standard']);

  return uniqueSorted([...committedFromBase, ...staged, ...unstaged, ...untracked]);
};
