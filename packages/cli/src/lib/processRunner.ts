import { spawnSync, type SpawnSyncOptionsWithStringEncoding, type SpawnSyncReturns } from 'node:child_process';

/**
 * Output cap for captured child processes. Node's default (1 MB) kills the child with ENOBUFS once a test suite,
 * verify command or worker prints more, and the step is then reported as failed although it passed.
 * Same value as the engine's SUBPROCESS_MAX_BUFFER.
 */
export const SUBPROCESS_MAX_BUFFER = 64 * 1024 * 1024;

export const runSpawnSync = (
  command: string,
  options: SpawnSyncOptionsWithStringEncoding,
): SpawnSyncReturns<string> => spawnSync(command, options);
