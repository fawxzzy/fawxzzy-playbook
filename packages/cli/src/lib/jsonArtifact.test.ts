import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emitJsonOutput, takeJsonOutputWriteFailure } from './jsonArtifact.js';

const roots: string[] = [];
const tempRoot = (): string => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-json-artifact-'));
  roots.push(root);
  return root;
};

describe('emitJsonOutput', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    takeJsonOutputWriteFailure();
    while (roots.length > 0) fs.rmSync(roots.pop() as string, { recursive: true, force: true });
  });

  // The --out write ran before console.log and threw, so an unwritable --out lost the JSON on stdout and the
  // command's catch block wrote (and failed) a second time.
  it('still prints the JSON when --out cannot be written, reports it once, and leaves no temp file', () => {
    const cwd = tempRoot();
    fs.mkdirSync(path.join(cwd, 'outdir'));
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    emitJsonOutput({ cwd, command: 'deps', payload: { command: 'deps', ok: true }, outFile: 'outdir' });
    emitJsonOutput({ cwd, command: 'deps', payload: { command: 'deps', error: 'x' }, outFile: 'outdir' });

    expect(JSON.parse(String(logSpy.mock.calls[0]?.[0]))).toEqual({ command: 'deps', ok: true });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(String(errorSpy.mock.calls[0]?.[0])).toContain('playbook deps: failed to write JSON artifact');
    expect(takeJsonOutputWriteFailure()).toContain('failed to write JSON artifact');
    expect(takeJsonOutputWriteFailure()).toBeUndefined();
    expect(fs.readdirSync(cwd)).toEqual(['outdir']);
  });

  it('writes --out and records no failure when the path is writable', () => {
    const cwd = tempRoot();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);

    emitJsonOutput({ cwd, command: 'deps', payload: { command: 'deps' }, outFile: 'out/deps.json' });

    expect(fs.existsSync(path.join(cwd, 'out', 'deps.json'))).toBe(true);
    expect(takeJsonOutputWriteFailure()).toBeUndefined();
  });
});
