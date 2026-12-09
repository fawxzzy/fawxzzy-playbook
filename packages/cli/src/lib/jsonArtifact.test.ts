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

  // A module-level flag set by the first failure skipped every later --out write in the same process until main.ts read it.
  it('still writes a later --out after an earlier write failed and was not yet taken', () => {
    const cwd = tempRoot();
    fs.mkdirSync(path.join(cwd, 'outdir'));
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    emitJsonOutput({ cwd, command: 'deps', payload: { command: 'deps', run: 1 }, outFile: 'outdir' });
    emitJsonOutput({ cwd, command: 'explain', payload: { command: 'explain', run: 2 }, outFile: 'out/explain.json' });

    const written = JSON.parse(fs.readFileSync(path.join(cwd, 'out', 'explain.json'), 'utf8'));
    expect(written.data).toEqual({ command: 'explain', run: 2 });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(takeJsonOutputWriteFailure()).toContain(`failed to write JSON artifact to ${path.join(cwd, 'outdir')}`);
  });

  it('retries the same --out path on the next call and writes it once it is writable', () => {
    const cwd = tempRoot();
    const target = path.join(cwd, 'deps.json');
    fs.mkdirSync(target);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    emitJsonOutput({ cwd, command: 'deps', payload: { command: 'deps', run: 1 }, outFile: 'deps.json' });
    fs.rmSync(target, { recursive: true });
    emitJsonOutput({ cwd, command: 'deps', payload: { command: 'deps', run: 2 }, outFile: 'deps.json' });

    expect(JSON.parse(fs.readFileSync(target, 'utf8')).data).toEqual({ command: 'deps', run: 2 });
  });

  it('writes --out and records no failure when the path is writable', () => {
    const cwd = tempRoot();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);

    emitJsonOutput({ cwd, command: 'deps', payload: { command: 'deps' }, outFile: 'out/deps.json' });

    expect(fs.existsSync(path.join(cwd, 'out', 'deps.json'))).toBe(true);
    expect(takeJsonOutputWriteFailure()).toBeUndefined();
  });
});
