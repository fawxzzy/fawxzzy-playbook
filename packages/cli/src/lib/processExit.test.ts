import { describe, expect, it, vi } from 'vitest';
import { exitAfterFlush, formatFatalError } from './processExit.js';

type FakeStream = {
  writableLength: number;
  write: (chunk: string, callback: () => void) => boolean;
  flush: () => void;
};

const fakeStream = (pending: number): FakeStream => {
  const callbacks: Array<() => void> = [];
  return {
    writableLength: pending,
    write: (_chunk, callback) => {
      callbacks.push(callback);
      return false;
    },
    flush() {
      this.writableLength = 0;
      callbacks.splice(0).forEach((callback) => callback());
    }
  };
};

describe('exitAfterFlush', () => {
  it('exits at once when nothing is buffered', () => {
    const exit = vi.fn();
    exitAfterFlush(3, { streams: [fakeStream(0), fakeStream(0)], exit });
    expect(exit).toHaveBeenCalledWith(3);
  });

  // On macOS, pipes are async: process.exit right after a large --json write dropped the tail of the output.
  it('waits for buffered stdout and stderr before exiting', () => {
    const exit = vi.fn();
    const stdout = fakeStream(65536);
    const stderr = fakeStream(10);
    exitAfterFlush(1, { streams: [stdout, stderr], exit });
    expect(exit).not.toHaveBeenCalled();

    stdout.flush();
    expect(exit).not.toHaveBeenCalled();
    stderr.flush();
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
  });
});

describe('formatFatalError', () => {
  it('prints one playbook-prefixed line instead of an unhandled-rejection stack trace', () => {
    expect(formatFatalError(new Error('bad input'), {})).toBe('playbook: bad input');
    expect(formatFatalError('plain', {})).toBe('playbook: plain');
  });

  it('adds the stack when PLAYBOOK_DEBUG is set', () => {
    const error = new Error('bad input');
    expect(formatFatalError(error, { PLAYBOOK_DEBUG: '1' })).toBe(`playbook: bad input\n${error.stack}`);
  });
});
