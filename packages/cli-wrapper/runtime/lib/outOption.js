// Commands that read `--out`. Every other command used to drop the option without a word, so a caller asking for
// an artifact got exit 0 and no file. `--out` given to any other command is now an error (exit 1), never ignored.
// Adding a command here is a promise that its runner writes `--out` in every output mode it supports.
export const OUT_OPTION_COMMANDS = new Set([
    'ai',
    'ask',
    'changelog',
    'commit',
    'contracts',
    'deps',
    'diagram',
    'explain',
    'failure',
    'graph',
    'index',
    'learn',
    'orchestrate',
    'patterns',
    'plan',
    'query',
    'release',
    'remediation-status',
    'session',
    'test-autofix',
    'test-fix-plan',
    'verify'
]);
/** The error for a `--out` the command would ignore, or undefined when the command reads it (or it is absent). */
export const unsupportedOutOptionMessage = (command, commandArgs) => {
    if (OUT_OPTION_COMMANDS.has(command) || !commandArgs.includes('--out'))
        return undefined;
    return `playbook ${command}: --out is not supported by this command (it writes no JSON artifact). Remove --out; use --json to print its result.`;
};
//# sourceMappingURL=outOption.js.map