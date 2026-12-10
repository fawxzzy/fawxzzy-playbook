import { execFileSync } from 'node:child_process';
import { createSpawnPlan } from './windows-spawn.mjs';
import { SUBPROCESS_MAX_BUFFER } from './subprocess-max-buffer.mjs';

const IS_WINDOWS = process.platform === 'win32';
const COMSPEC = process.env.ComSpec || 'cmd.exe';
export const PNPM_BIN = 'pnpm';

export const shouldUseCmd = (command) => {
  if (!IS_WINDOWS) return false;
  const normalized = command.toLowerCase();
  return (
    normalized.endsWith('.cmd') ||
    normalized.endsWith('.bat') ||
    normalized === 'pnpm' ||
    normalized === 'npm' ||
    normalized === 'npx' ||
    normalized === 'corepack'
  );
};

const withMergedEnv = (options = {}) => ({
  ...options,
  env: { ...process.env, ...(options.env ?? {}) }
});

const logFailureContext = (command, options = {}) => {
  if (command !== PNPM_BIN) return;
  const cwd = options.cwd ?? process.cwd();
  const pathLength = (process.env.PATH ?? '').length;
  console.error(`[spawn-debug] pathLength=${pathLength} pnpmBin=${PNPM_BIN} cwd=${cwd}`);
};

const runExecFileSync = (command, args, options = {}) => {
  if (shouldUseCmd(command)) {
    // createSpawnPlan quotes and ^-escapes each argument for cmd, so spaces, &, |, % and ^ reach the program intact.
    // It resolves the shim from the env the child gets (run/runLogged merge options.env over process.env).
    const plan = createSpawnPlan(command, args, { comspec: COMSPEC, env: options.env ?? process.env });
    try {
      return execFileSync(plan.file, plan.args, { maxBuffer: SUBPROCESS_MAX_BUFFER, ...options, ...plan.options });
    } catch (error) {
      // The error's first line would show the escaped cmd.exe line; name the command that was asked for instead.
      if (error instanceof Error) {
        error.message = error.message.replace(/^Command failed: .*/, `Command failed: ${[command, ...args].join(' ')}`);
      }
      throw error;
    }
  }

  return execFileSync(command, args, { maxBuffer: SUBPROCESS_MAX_BUFFER, ...options });
};

export const run = (command, args, options = {}) => {
  const mergedOptions = withMergedEnv(options);
  try {
    return runExecFileSync(command, args, {
      stdio: 'pipe',
      encoding: 'utf8',
      ...mergedOptions
    });
  } catch (error) {
    logFailureContext(command, mergedOptions);
    throw error;
  }
};

export const runLogged = (command, args, options = {}) => {
  const mergedOptions = withMergedEnv(options);
  try {
    return runExecFileSync(command, args, {
      stdio: 'inherit',
      ...mergedOptions
    });
  } catch (error) {
    logFailureContext(command, mergedOptions);
    throw error;
  }
};
