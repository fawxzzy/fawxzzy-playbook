#!/usr/bin/env node
import fs from 'node:fs';
import { ExitCode } from './lib/cliContract.js';
import { hasRegisteredCommand, listRegisteredCommands, runRegisteredCommand } from './commands/index.js';
import { resolveTargetRepoRoot, stripGlobalRepoOption } from './lib/repoRoot.js';
import { firstPositionalArg } from './lib/positionalArgs.js';
import { withoutGitOptionValues } from './commands/commit.js';
import { takeJsonOutputWriteFailure } from './lib/jsonArtifact.js';
import { unsupportedOutOptionMessage } from './lib/outOption.js';
import { beginRuntimeCycle, endRuntimeCycle } from './lib/runtimeObservability.js';
import { exitAfterFlush, formatFatalError } from './lib/processExit.js';
const rawArgs = process.argv.slice(2);
const parseFlag = (allArgs, flag) => allArgs.includes(flag);
const parseOptionValue = (allArgs, name) => {
    const index = allArgs.indexOf(name);
    return index >= 0 && allArgs[index + 1] ? String(allArgs[index + 1]) : undefined;
};
const stripped = stripGlobalRepoOption(rawArgs);
const repo = stripped.repo;
// Global options whose next argument is a value, not the command name (`--format json rules`).
const GLOBAL_VALUE_OPTIONS = new Set(['--format', '--out']);
const findCommandIndex = (list) => list.findIndex((arg, index) => !arg.startsWith('-') && !(index > 0 && GLOBAL_VALUE_OPTIONS.has(list[index - 1])));
// Commands whose arguments go to another program as-is (`commit -m "--out=x"` is a message, not an option).
const PASS_THROUGH_COMMANDS = new Set(['commit']);
const rawCommandIndex = findCommandIndex(stripped.args);
const passThroughFrom = rawCommandIndex >= 0 && PASS_THROUGH_COMMANDS.has(stripped.args[rawCommandIndex]) ? rawCommandIndex : stripped.args.length;
// Command parsers read `--format X` / `--out X` as two arguments; split the documented `--format=json` form.
const args = stripped.args.flatMap((arg, index) => {
    const match = index <= passThroughFrom ? /^(--format|--out)=(.*)$/.exec(arg) : null;
    return match ? [match[1], match[2]] : [arg];
});
const formatFromArgs = (allArgs) => {
    if (parseFlag(allArgs, '--json')) {
        return 'json';
    }
    const format = parseOptionValue(allArgs, '--format');
    return format === 'json' ? 'json' : 'text';
};
const commandIndex = findCommandIndex(args);
const commandArg = commandIndex >= 0 ? args[commandIndex] : undefined;
const command = commandArg ?? '';
// Commands read --out from their own arguments; carry a global --out given before the command along.
const globalOutArgs = () => {
    const before = commandIndex >= 0 ? args.slice(0, commandIndex) : [];
    const index = before.indexOf('--out');
    return index >= 0 ? before.slice(index, index + 2) : [];
};
// Not for a pass-through command: appended after its `--`, the global --out would reach git as a pathspec.
const commandArgs = commandIndex >= 0
    ? [...args.slice(commandIndex + 1), ...(PASS_THROUGH_COMMANDS.has(command) ? [] : globalOutArgs())]
    : [];
const pilotRepoFromCommandArgs = command === 'pilot' ? parseOptionValue(commandArgs, '--repo') : undefined;
const isReportOnlyCommand = () => command === 'learn' && firstPositionalArg(commandArgs) === 'doctrine';
// Playbook flags are read from every argument, except git option values after a pass-through command:
// `commit -m "--json"` is a commit message, not JSON mode.
const flagArgs = commandIndex >= 0 && PASS_THROUGH_COMMANDS.has(command)
    ? [...args.slice(0, commandIndex + 1), ...withoutGitOptionValues(args.slice(commandIndex + 1))]
    : args;
const ci = parseFlag(flagArgs, '--ci');
const format = formatFromArgs(flagArgs);
const quiet = parseFlag(flagArgs, '--quiet') || ci;
const explain = parseFlag(flagArgs, '--explain');
const resolveRuntimeRepoRoot = (fallbackRoot) => {
    if (command !== 'pilot') {
        return fallbackRoot;
    }
    const pilotRepoArg = parseOptionValue(commandArgs, '--repo');
    if (!pilotRepoArg) {
        return fallbackRoot;
    }
    try {
        return resolveTargetRepoRoot(process.cwd(), pilotRepoArg);
    }
    catch {
        return fallbackRoot;
    }
};
const showHelp = () => {
    const commandRows = listRegisteredCommands().map((entry) => `  ${entry.name.padEnd(27)} ${entry.description}`);
    console.log(`Usage: playbook [global-options] <command> [options]

Lightweight project governance CLI

Commands:
${commandRows.join('\n')}

Global options:
  --repo <path>               Target repository root for command execution
  --ci                        CI mode (deterministic, quiet unless errors)
  --format <text|json>        Output format (default text; verify also supports sarif)
  --json                      Alias for --format=json
  --out <path>                Write the JSON result as an artifact (any format; raw SARIF for verify --format sarif); an error for commands without one
  --quiet                     Suppress success output in text mode
  --explain                   Show why findings matter and how to fix them (text mode)
  --policy                    Enable policy enforcement mode for verify
  --help                      Show help
  --version                   Show version`);
};
const globalHelpRequested = parseFlag(flagArgs, '--help') || parseFlag(flagArgs, '-h');
if (args.length === 0 || (globalHelpRequested && !commandArg)) {
    showHelp();
    process.exit(ExitCode.Success);
}
const readCliVersion = () => {
    const packageJson = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    return packageJson.version ?? 'unknown';
};
// --version/-V is a global flag only before the command; after it, the option belongs to the command (e.g. changelog append --version).
const versionFlagIndex = args.findIndex((arg) => arg === '--version' || arg === '-V');
if (versionFlagIndex >= 0 && (commandIndex < 0 || versionFlagIndex < commandIndex)) {
    console.log(readCliVersion());
    process.exit(ExitCode.Success);
}
// Telemetry must never change a command's outcome or hide its original error.
const recordRuntimeCycle = (...input) => {
    try {
        endRuntimeCycle(...input);
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`playbook: runtime observability write skipped: ${message}`);
    }
};
const run = async () => {
    if (!hasRegisteredCommand(command)) {
        showHelp();
        exitAfterFlush(ExitCode.Failure);
        return;
    }
    // A `--out` the command would drop is an error, not a silent exit 0 with no file.
    // A pass-through command (`commit`) drops Playbook's --out given before it or among its own options; git option values
    // and pathspecs (`commit -m "--out"`) are not options.
    const outCheckArgs = PASS_THROUGH_COMMANDS.has(command)
        ? [...args.slice(0, commandIndex), ...withoutGitOptionValues(commandArgs)]
        : commandArgs;
    const outOptionError = unsupportedOutOptionMessage(command, outCheckArgs);
    if (outOptionError) {
        if (format === 'json') {
            console.log(JSON.stringify({ schemaVersion: '1.0', command, error: outOptionError }, null, 2));
        }
        else {
            console.error(outOptionError);
        }
        exitAfterFlush(ExitCode.Failure);
        return;
    }
    let targetCwd = '';
    try {
        targetCwd = resolveTargetRepoRoot(process.cwd(), repo ?? pilotRepoFromCommandArgs);
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(message);
        exitAfterFlush(ExitCode.Failure);
        return;
    }
    const playbookVersion = readCliVersion();
    const childCommands = command === 'pilot' ? ['context', 'index', 'query modules', 'verify', 'plan'] : [];
    const runtimeRepoRoot = resolveRuntimeRepoRoot(targetCwd);
    const reportOnly = isReportOnlyCommand();
    const cycle = reportOnly
        ? null
        : beginRuntimeCycle({
            repoRoot: runtimeRepoRoot,
            triggerCommand: command,
            childCommands,
            playbookVersion
        });
    const startedAt = Date.now();
    try {
        const commandResult = await runRegisteredCommand(command, {
            cwd: targetCwd,
            args,
            commandArgs,
            ci,
            explain,
            format,
            quiet
        });
        // A JSON result whose --out write failed was printed and reported already; the run still must not exit 0.
        const exitCode = takeJsonOutputWriteFailure() !== undefined && commandResult.exitCode === ExitCode.Success
            ? ExitCode.Failure
            : commandResult.exitCode;
        if (cycle) {
            cycle.childCommands = commandResult.childCommands;
            recordRuntimeCycle(cycle, {
                exitCode,
                durationMs: Date.now() - startedAt
            });
        }
        exitAfterFlush(exitCode);
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (cycle) {
            recordRuntimeCycle(cycle, {
                exitCode: ExitCode.Failure,
                durationMs: Date.now() - startedAt,
                error: message
            });
        }
        throw error;
    }
};
// A command that throws gets one readable line and exit 1, not an unhandled-rejection stack trace.
run().catch((error) => {
    console.error(formatFatalError(error));
    exitAfterFlush(ExitCode.Failure);
});
//# sourceMappingURL=main.js.map