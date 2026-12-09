#!/usr/bin/env node
import fs from 'node:fs';
import { ExitCode } from './lib/cliContract.js';
import { hasRegisteredCommand, listRegisteredCommands, runRegisteredCommand } from './commands/index.js';
import { resolveTargetRepoRoot, stripGlobalRepoOption } from './lib/repoRoot.js';
import { beginRuntimeCycle, endRuntimeCycle } from './lib/runtimeObservability.js';
const rawArgs = process.argv.slice(2);
const parseFlag = (allArgs, flag) => allArgs.includes(flag);
const parseOptionValue = (allArgs, name) => {
    const index = allArgs.indexOf(name);
    return index >= 0 && allArgs[index + 1] ? String(allArgs[index + 1]) : undefined;
};
const { args, repo } = stripGlobalRepoOption(rawArgs);
const formatFromArgs = (allArgs) => {
    if (parseFlag(allArgs, '--json')) {
        return 'json';
    }
    const format = parseOptionValue(allArgs, '--format');
    return format === 'json' ? 'json' : 'text';
};
const commandArg = args.find((arg) => !arg.startsWith('-'));
const commandIndex = commandArg ? args.indexOf(commandArg) : -1;
const command = commandArg ?? '';
const commandArgs = commandIndex >= 0 ? args.slice(commandIndex + 1) : [];
const pilotRepoFromCommandArgs = command === 'pilot' ? parseOptionValue(commandArgs, '--repo') : undefined;
const isReportOnlyCommand = () => command === 'learn' && commandArgs.find((arg) => !arg.startsWith('-')) === 'doctrine';
const ci = parseFlag(args, '--ci');
const format = formatFromArgs(args);
const quiet = parseFlag(args, '--quiet') || ci;
const explain = parseFlag(args, '--explain');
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
  --out <path>                Write JSON output artifacts, or raw SARIF for verify --format sarif
  --quiet                     Suppress success output in text mode
  --explain                   Show why findings matter and how to fix them (text mode)
  --policy                    Enable policy enforcement mode for verify
  --help                      Show help
  --version                   Show version`);
};
const globalHelpRequested = parseFlag(args, '--help') || parseFlag(args, '-h');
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
        process.exit(ExitCode.Failure);
    }
    let targetCwd = '';
    try {
        targetCwd = resolveTargetRepoRoot(process.cwd(), repo ?? pilotRepoFromCommandArgs);
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(message);
        process.exit(ExitCode.Failure);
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
        if (cycle) {
            cycle.childCommands = commandResult.childCommands;
            recordRuntimeCycle(cycle, {
                exitCode: commandResult.exitCode,
                durationMs: Date.now() - startedAt
            });
        }
        process.exit(commandResult.exitCode);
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
void run();
//# sourceMappingURL=main.js.map