// Commands that read `--out`. Every other command used to drop the option without a word, so a caller asking for
// an artifact got exit 0 and no file. `--out` given to any other command is now an error (exit 1), never ignored.
// Adding a command here is a promise that each of its subcommands writes `--out` in every output mode it supports,
// or rejects it with `unsupportedSubcommandOutMessage` (`session show`, `changelog validate`, `learn doctrine`).
// `.github/` and `scripts/` callers are checked against this list by outOption.test.ts.
export const OUT_OPTION_COMMANDS: ReadonlySet<string> = new Set([
  'ai',
  'ask',
  'changelog',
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
  'test-triage',
  'verify'
]);

/** The error for a `--out` the command would ignore, or undefined when the command reads it (or it is absent). */
export const unsupportedOutOptionMessage = (command: string, commandArgs: readonly string[]): string | undefined => {
  if (OUT_OPTION_COMMANDS.has(command) || !commandArgs.some((arg) => arg === '--out' || arg.startsWith('--out='))) return undefined;
  return `playbook ${command}: --out is not supported by this command (it writes no JSON artifact). Remove --out; use --json to print its result.`;
};

/** The error for `--out` on a subcommand that writes no JSON artifact, in a command whose other subcommands do. */
export const unsupportedSubcommandOutMessage = (command: string, subcommand: string): string =>
  `playbook ${command} ${subcommand}: --out is not supported by this subcommand (it writes no JSON artifact). Remove --out; use --json to print its result.`;
