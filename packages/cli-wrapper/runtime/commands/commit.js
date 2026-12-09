import { spawnSync } from 'node:child_process';
import { ExitCode } from '../lib/cliContract.js';
import { printCommandHelp } from '../lib/commandSurface.js';
const runChild = (cwd, command, args) => {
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
// git commit options whose next argument is a value: copied as-is so a message like `-m "--json"` survives.
const GIT_VALUE_OPTIONS = new Set(['-m', '--message', '-F', '--file', '-C', '--reuse-message', '-c', '--reedit-message', '--author', '--date', '-t', '--template', '--cleanup', '--fixup', '--squash', '--trailer']);
export const toGitCommitArgs = (commitArgs) => {
    const gitArgs = [];
    for (let index = 0; index < commitArgs.length; index += 1) {
        const arg = commitArgs[index];
        if (GIT_VALUE_OPTIONS.has(arg)) {
            gitArgs.push(arg, ...commitArgs.slice(index + 1, index + 2));
            index += 1;
        }
        else if (PLAYBOOK_GLOBAL_VALUE_OPTIONS.has(arg)) {
            index += 1;
        }
        else if (/^(--format|--out)=/.test(arg)) {
            continue;
        }
        else if (!PLAYBOOK_GLOBAL_FLAGS.has(arg)) {
            gitArgs.push(arg);
        }
    }
    return gitArgs;
};
/** The commit arguments without git option values, so `-m "--help"` or `-m "--json"` is not read as a Playbook flag. */
export const withoutGitOptionValues = (commitArgs) => {
    const kept = [];
    for (let index = 0; index < commitArgs.length; index += 1) {
        if (GIT_VALUE_OPTIONS.has(commitArgs[index])) {
            index += 1;
        }
        else {
            kept.push(commitArgs[index]);
        }
    }
    return kept;
};
export const runCommit = async (cwd, commitArgs, options) => {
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
    if (runChild(cwd, process.execPath, [process.argv[1], 'release', 'sync']) !== 0)
        return ExitCode.Failure;
    if (runChild(cwd, 'git', ['add', '-A']) !== 0)
        return ExitCode.Failure;
    if (runChild(cwd, 'git', ['commit', ...toGitCommitArgs(commitArgs)]) !== 0)
        return ExitCode.Failure;
    return ExitCode.Success;
};
//# sourceMappingURL=commit.js.map