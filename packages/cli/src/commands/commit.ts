import { spawnSync } from 'node:child_process';
import { ExitCode } from '../lib/cliContract.js';
import { printCommandHelp } from '../lib/commandSurface.js';

export type CommitOptions = {
  format: 'text' | 'json';
  quiet: boolean;
  help?: boolean;
};

const runChild = (cwd: string, command: string, args: string[]): number => {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  return result.status ?? 1;
};

export const runCommit = async (cwd: string, commitArgs: string[], options: CommitOptions): Promise<number> => {
  if (options.help) {
    printCommandHelp({
      usage: 'playbook commit [git-commit-args]',
      description: 'Run release sync, stage all changes, then execute git commit with pass-through arguments.',
      options: [
        '-m <message>         pass-through to git commit',
        '--help               show help'
      ],
      artifacts: ['docs/CHANGELOG.md', 'packages/**/package.json']
    });
    return ExitCode.Success;
  }

  // Re-enter the running CLI entry with node: a bare `pnpm` is a .cmd shim on Windows (ENOENT without a shell) and `pnpm playbook` does not exist in consumer repos.
  if (runChild(cwd, process.execPath, [process.argv[1], 'release', 'sync']) !== 0) return ExitCode.Failure;
  if (runChild(cwd, 'git', ['add', '-A']) !== 0) return ExitCode.Failure;
  if (runChild(cwd, 'git', ['commit', ...commitArgs]) !== 0) return ExitCode.Failure;

  return ExitCode.Success;
};

