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
  if (result.error) {
    console.error(`playbook commit: could not start ${command}: ${result.error.message}`);
    return 1;
  }
  return result.status ?? 1;
};

// Playbook's global flags arrive in the command args; git commit rejects them ("unknown option"), so they stay here.
// --quiet is kept: git commit has it with the same meaning.
const PLAYBOOK_GLOBAL_FLAGS = new Set(['--json', '--ci', '--explain']);
const PLAYBOOK_GLOBAL_VALUE_OPTIONS = new Set(['--format', '--out']);
// git commit long options that take a required value (`--opt value` or `--opt=value`).
const GIT_LONG_VALUE_OPTIONS = new Set(['--message', '--file', '--reuse-message', '--reedit-message', '--author', '--date', '--template', '--cleanup', '--fixup', '--squash', '--trailer', '--pathspec-from-file']);
// git commit long options that take no value or only an attached one (`--untracked-files=no`, `--gpg-sign=key`); each also has a `--no-` form.
const GIT_LONG_OTHER_OPTIONS = ['--all', '--patch', '--interactive', '--include', '--only', '--amend', '--reset-author', '--short', '--branch', '--porcelain', '--long', '--null', '--ahead-behind', '--signoff', '--edit', '--verify', '--allow-empty', '--allow-empty-message', '--post-rewrite', '--dry-run', '--status', '--verbose', '--quiet', '--untracked-files', '--gpg-sign', '--pathspec-file-nul'];
const GIT_LONG_OPTION_NAMES = [...GIT_LONG_VALUE_OPTIONS, ...GIT_LONG_OTHER_OPTIONS].flatMap((name) => [name, `--no-${name.slice(2)}`]);

/**
 * git accepts any unambiguous prefix of a long option (`--mess` is `--message`). A prefix shared with a value option counts
 * as one: git either reads it so or rejects the whole command as ambiguous, and in neither case is the next argument Playbook's.
 */
const isGitLongValueOption = (name: string): boolean => {
  if (GIT_LONG_OPTION_NAMES.includes(name)) return GIT_LONG_VALUE_OPTIONS.has(name);
  return name.length > 2 && [...GIT_LONG_VALUE_OPTIONS].some((option) => option.startsWith(name));
};
// git commit short options with a required value: the rest of the cluster (`-m"x"`, `-am--json`) or else the next argument.
const GIT_SHORT_VALUE_LETTERS = new Set(['m', 'F', 'C', 'c', 't']);
// Short options whose value is optional and only ever attached (`-uno`, `-Skeyid`): the rest of the cluster is that value.
const GIT_SHORT_ATTACHED_ONLY_LETTERS = new Set(['u', 'S']);

/** What git does with one `git commit` argument; `null` means a plain option or positional that Playbook may read. */
type GitArgRole = 'value-option' | 'value' | 'separator' | 'pathspec' | null;

/**
 * Classify the commit arguments the way git's option parser reads them, so a message such as `-am "--json"`,
 * `-m--json`, `--message=--help` or anything after `--` is never taken for a Playbook flag.
 */
const classifyGitCommitArgs = (commitArgs: readonly string[]): GitArgRole[] => {
  const roles: GitArgRole[] = commitArgs.map(() => null);
  for (let index = 0; index < commitArgs.length; index += 1) {
    const arg = commitArgs[index];
    if (arg === '--') {
      roles[index] = 'separator';
      for (let rest = index + 1; rest < commitArgs.length; rest += 1) roles[rest] = 'pathspec';
      break;
    }
    if (arg.startsWith('--')) {
      const name = arg.includes('=') ? arg.slice(0, arg.indexOf('=')) : arg;
      if (!isGitLongValueOption(name)) continue;
      roles[index] = 'value-option';
      if (name === arg && index + 1 < commitArgs.length) {
        roles[index + 1] = 'value';
        index += 1;
      }
      continue;
    }
    if (!arg.startsWith('-') || arg.length < 2) continue;
    for (let position = 1; position < arg.length; position += 1) {
      const letter = arg[position];
      if (GIT_SHORT_ATTACHED_ONLY_LETTERS.has(letter)) break;
      if (!GIT_SHORT_VALUE_LETTERS.has(letter)) continue;
      roles[index] = 'value-option';
      if (position === arg.length - 1 && index + 1 < commitArgs.length) {
        roles[index + 1] = 'value';
        index += 1;
      }
      break;
    }
  }
  return roles;
};

export const toGitCommitArgs = (commitArgs: string[]): string[] => {
  const roles = classifyGitCommitArgs(commitArgs);
  const gitArgs: string[] = [];
  for (let index = 0; index < commitArgs.length; index += 1) {
    const arg = commitArgs[index];
    if (roles[index] !== null) {
      gitArgs.push(arg);
    } else if (PLAYBOOK_GLOBAL_VALUE_OPTIONS.has(arg)) {
      index += 1;
    } else if (/^(--format|--out)=/.test(arg)) {
      continue;
    } else if (!PLAYBOOK_GLOBAL_FLAGS.has(arg)) {
      gitArgs.push(arg);
    }
  }
  return gitArgs;
};

/** The commit arguments without git option values or pathspecs, so `-am "--help"` or `-- --json` is not read as a Playbook flag. */
export const withoutGitOptionValues = (commitArgs: string[]): string[] => {
  const roles = classifyGitCommitArgs(commitArgs);
  return commitArgs.filter((_, index) => roles[index] === null);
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
  if (runChild(cwd, 'git', ['commit', ...toGitCommitArgs(commitArgs)]) !== 0) return ExitCode.Failure;

  return ExitCode.Success;
};

