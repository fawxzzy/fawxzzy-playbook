import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { resolveSessionMergeInputs } from './sessionMergeInputs.js';

const createFile = (filePath: string): void => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, '{}\n', 'utf8');
};

describe('resolveSessionMergeInputs', () => {
  it('supports explicit file inputs', () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-cli-session-'));
    createFile(path.join(cwd, '.playbook/sessions/one.json'));
    createFile(path.join(cwd, '.playbook/sessions/two.json'));

    const resolved = resolveSessionMergeInputs(cwd, ['.playbook/sessions/one.json', '.playbook/sessions/two.json']);

    expect(resolved).toEqual([
      path.join(cwd, '.playbook/sessions/one.json'),
      path.join(cwd, '.playbook/sessions/two.json')
    ]);
  });

  it('supports directory inputs by expanding top-level json files', () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-cli-session-dir-'));
    createFile(path.join(cwd, '.playbook/sessions/b.json'));
    createFile(path.join(cwd, '.playbook/sessions/a.json'));
    createFile(path.join(cwd, '.playbook/sessions/ignore.txt'));

    const resolved = resolveSessionMergeInputs(cwd, ['.playbook/sessions']);

    expect(resolved).toEqual([
      path.join(cwd, '.playbook/sessions/a.json'),
      path.join(cwd, '.playbook/sessions/b.json')
    ]);
  });

  it('supports glob inputs', () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-cli-session-glob-'));
    createFile(path.join(cwd, '.playbook/sessions/2.json'));
    createFile(path.join(cwd, '.playbook/sessions/1.json'));

    const resolved = resolveSessionMergeInputs(cwd, ['.playbook/sessions/*.json']);

    expect(resolved).toEqual([
      path.join(cwd, '.playbook/sessions/1.json'),
      path.join(cwd, '.playbook/sessions/2.json')
    ]);
  });

  it('warns when a glob input has no matches', () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-cli-session-empty-glob-'));
    const warn = vi.fn();

    const resolved = resolveSessionMergeInputs(cwd, ['.playbook/sessions/*.json'], { warn });

    expect(resolved).toEqual([]);
    expect(warn).toHaveBeenCalledWith('No snapshot files matched glob pattern: .playbook/sessions/*.json');
  });
});

describe('runSession --out', () => {
  it('refuses --out on subcommands that write no file instead of dropping it', async () => {
    const { runSession } = await import('./session.js');
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-cli-session-out-'));
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      for (const args of [['show'], ['pin', '.playbook/plan.json'], ['resume'], ['clear'], ['cleanup'], ['--out', 'x.json', 'show']]) {
        const exitCode = await runSession(repo, [...args, '--out', 'session.json'], { format: 'json', quiet: false });
        expect(exitCode, args.join(' ')).toBe(1);
        const payload = JSON.parse(String(logSpy.mock.calls.at(-1)?.[0]));
        expect(payload.summary).toMatch(/^playbook session (show|pin|resume|clear|cleanup): --out is not supported by this subcommand/);
      }
      expect(fs.existsSync(path.join(repo, 'session.json'))).toBe(false);
      expect(fs.existsSync(path.join(repo, 'x.json'))).toBe(false);
    } finally {
      logSpy.mockRestore();
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });
});

describe('runSession pin', () => {
  it('reads the artifact positional past option values', async () => {
    const { runSession } = await import('./session.js');
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-cli-session-pin-'));
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const exitCode = await runSession(repo, ['pin', '--kind', 'plan', '.playbook/plan.json'], { format: 'json', quiet: false });
      expect(exitCode).toBe(0);
      const payload = JSON.parse(String(logSpy.mock.calls.at(-1)?.[0]));
      expect(payload.summary).toBe('Pinned artifact: .playbook/plan.json');
    } finally {
      logSpy.mockRestore();
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it('reads the subcommand past option values given before it', async () => {
    const { runSession } = await import('./session.js');
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-cli-session-pin-'));
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      // `--kind plan` before `pin` used to make `plan` the subcommand.
      const exitCode = await runSession(repo, ['--kind', 'plan', 'pin', '.playbook/plan.json'], { format: 'json', quiet: false });
      expect(exitCode).toBe(0);
      const payload = JSON.parse(String(logSpy.mock.calls.at(-1)?.[0]));
      expect(payload.summary).toBe('Pinned artifact: .playbook/plan.json');
    } finally {
      logSpy.mockRestore();
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });
});
