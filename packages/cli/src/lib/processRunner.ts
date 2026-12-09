import { spawnSync, type SpawnSyncOptionsWithStringEncoding, type SpawnSyncReturns } from 'node:child_process';

// Output cap for captured child processes: one definition, in core (packages/core/src/subprocess.ts).
export { SUBPROCESS_MAX_BUFFER } from '@zachariahredfield/playbook-core';

export const runSpawnSync = (
  command: string,
  options: SpawnSyncOptionsWithStringEncoding,
): SpawnSyncReturns<string> => spawnSync(command, options);
