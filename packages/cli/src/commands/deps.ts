import { queryDependencies, type RepositoryModule } from '@zachariahredfield/playbook-engine';
import { ExitCode } from '../lib/cliContract.js';
import { emitJsonOutput, writeRequestedJsonArtifact } from '../lib/jsonArtifact.js';

type DepsOptions = {
  format: 'text' | 'json';
  quiet: boolean;
  outFile?: string;
};

// Options whose next argument is a value, not the module positional.
const VALUE_OPTIONS = new Set(['--out', '--format']);

const firstPositionalArg = (args: string[]): string | undefined =>
  args.find((arg, index) => !arg.startsWith('-') && !(index > 0 && VALUE_OPTIONS.has(args[index - 1])));

const printGraph = (graph: RepositoryModule[]): void => {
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

export const runDeps = async (cwd: string, commandArgs: string[], options: DepsOptions): Promise<number> => {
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
        const deps = payload.dependencies as string[];
        console.log(`${payload.module}: ${deps.length > 0 ? deps.join(', ') : 'none'}`);
      } else {
        printGraph(payload.dependencies as RepositoryModule[]);
      }
    }

    return ExitCode.Success;
  } catch (error) {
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
    } else {
      console.error(message);
    }

    return ExitCode.Failure;
  }
};
