type FlushableStream = {
  writableLength: number;
  write: (chunk: string, callback: () => void) => boolean;
};

type ExitDeps = {
  streams?: FlushableStream[];
  exit?: (code: number) => void;
};

/**
 * Exit with `code` once stdout and stderr have flushed. On platforms where pipes are async (macOS), calling
 * process.exit right after a large write drops the unwritten tail, so a piped `--json` result could be cut off.
 * An empty write's callback runs after every earlier write on that stream has been handed to the OS.
 */
export const exitAfterFlush = (code: number, deps: ExitDeps = {}): void => {
  const streams = deps.streams ?? [process.stdout, process.stderr];
  const exit = deps.exit ?? ((exitCode: number) => process.exit(exitCode));
  // If a stream is closed (EPIPE) its callback may never run; the process then ends on its own with this code.
  if (!deps.exit) process.exitCode = code;

  const pending = streams.filter((stream) => stream.writableLength > 0);
  if (pending.length === 0) {
    exit(code);
    return;
  }

  let remaining = pending.length;
  for (const stream of pending) {
    stream.write('', () => {
      remaining -= 1;
      if (remaining === 0) exit(code);
    });
  }
};

/** One readable line for an error that escaped a command; the stack only with PLAYBOOK_DEBUG set. */
export const formatFatalError = (error: unknown, env: NodeJS.ProcessEnv = process.env): string => {
  const message = error instanceof Error ? error.message : String(error);
  const line = `playbook: ${message}`;
  if (env.PLAYBOOK_DEBUG && error instanceof Error && error.stack) {
    return `${line}\n${error.stack}`;
  }
  return line;
};
