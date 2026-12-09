import { spawnSync } from 'node:child_process';
import { createSpawnPlan } from '../../../scripts/windows-spawn.mjs';

const rawArgs = process.argv.slice(2);
const args = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs;
const hasExplicitFileParallelism = args.some((arg) => arg.startsWith('--fileParallelism'));
const hasExplicitPool = args.some((arg) => arg.startsWith('--pool'));

// No spawn `shell` option (DEP0190: args joined unquoted); the vitest shim goes through createSpawnPlan on Windows.
const run = (command, commandArgs) => {
  const plan = createSpawnPlan(command, commandArgs);
  return spawnSync(plan.file, plan.args, { stdio: 'inherit', ...plan.options });
};

const exitWith = (result) => {
  if (typeof result.status === 'number') process.exit(result.status);
  process.exit(1);
};

const defaultVitestArgs = ['run'];

// Windows engine tests are git- and temp-heavy; serial file execution avoids worker timeout pressure.
if (process.platform === 'win32' && !hasExplicitFileParallelism) {
  defaultVitestArgs.push('--fileParallelism=false');
}

// Explicit thread workers avoid the Windows worker RPC timeout seen at suite teardown.
if (process.platform === 'win32' && !hasExplicitPool) {
  defaultVitestArgs.push('--pool=threads');
}

const result = run('vitest', [...defaultVitestArgs, ...args]);
exitWith(result);
