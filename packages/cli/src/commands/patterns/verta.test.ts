import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExitCode } from '../../lib/cliContract.js';
import { runPatternsVerta } from './verta.js';

const createRepo = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-patterns-verta-'));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('runPatternsVerta', () => {
  // `--format <value>`, `--ci` and `--explain` were kept in the args, so `verta --format json gate` was rejected as an
  // unsupported subcommand.
  it('skips global options before the gate subcommand', () => {
    const repo = createRepo();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(runPatternsVerta(repo, ['--format', 'json', '--ci', '--explain', 'gate'], { format: 'json', quiet: false })).toBe(ExitCode.Failure);
    const payload = JSON.parse(String(logSpy.mock.calls.at(-1)?.[0]));
    expect(payload.action).toBe('verta-gate');
    expect(payload.error).not.toContain('unsupported subcommand');
  });

  it('rejects an unknown subcommand', () => {
    const repo = createRepo();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(runPatternsVerta(repo, ['--format', 'json', 'bogus'], { format: 'json', quiet: false })).toBe(ExitCode.Failure);
    expect(JSON.parse(String(logSpy.mock.calls.at(-1)?.[0]))).toMatchObject({ action: 'verta', error: expect.stringContaining('unsupported subcommand') });
  });
});
