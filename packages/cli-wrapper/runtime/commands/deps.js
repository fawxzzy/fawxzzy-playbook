import { queryDependencies } from '@zachariahredfield/playbook-engine';
import { ExitCode } from '../lib/cliContract.js';
import { emitJsonOutput, writeRequestedJsonArtifact } from '../lib/jsonArtifact.js';
import { firstPositionalArg } from '../lib/positionalArgs.js';
const printGraph = (graph) => {
    console.log('Dependencies');
    console.log('────────────');
    if (graph.length === 0) {
        console.log('none');
        return;
    }
    for (const moduleEntry of graph) {
        console.log(`${moduleEntry.name}: ${moduleEntry.dependencies.length > 0 ? moduleEntry.dependencies.join(', ') : 'none'}`);
    }
};
export const runDeps = async (cwd, commandArgs, options) => {
    const moduleArg = firstPositionalArg(commandArgs);
    try {
        const payload = queryDependencies(cwd, moduleArg);
        if (options.format === 'json') {
            emitJsonOutput({ cwd, command: 'deps', payload, outFile: options.outFile });
            return ExitCode.Success;
        }
        writeRequestedJsonArtifact({ cwd, command: 'deps', payload, outFile: options.outFile });
        if (!options.quiet) {
            if (payload.module) {
                console.log('Dependencies');
                console.log('────────────');
                const deps = payload.dependencies;
                console.log(`${payload.module}: ${deps.length > 0 ? deps.join(', ') : 'none'}`);
            }
            else {
                printGraph(payload.dependencies);
            }
        }
        return ExitCode.Success;
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (options.format === 'json') {
            emitJsonOutput({
                cwd,
                command: 'deps',
                payload: {
                    schemaVersion: '1.0',
                    command: 'deps',
                    module: moduleArg ?? null,
                    error: message
                },
                outFile: options.outFile
            });
        }
        else {
            console.error(message);
        }
        return ExitCode.Failure;
    }
};
//# sourceMappingURL=deps.js.map