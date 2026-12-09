import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExitCode } from '../../lib/cliContract.js';
import { runPatternsProposals } from './proposals.js';

const createRepo = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-patterns-proposals-'));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('runPatternsProposals', () => {
  // The subcommand was read as commandArgs[0], so `proposals --format json promote` generated proposals instead.
  it('reads the promote subcommand past an option value', () => {
    const repo = createRepo();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(runPatternsProposals(repo, ['--format', 'json', 'promote'], { format: 'json', quiet: false })).toBe(ExitCode.Failure);
    expect(JSON.parse(String(logSpy.mock.calls.at(-1)?.[0]))).toMatchObject({
      action: 'proposals-promote',
      error: expect.stringContaining('Usage: playbook patterns proposals promote')
    });
  });

  // With no subcommand the bridge generates proposals, which needs the cross-repo candidates artifact; reaching that
  // error (not a promote usage error) shows the --repo value was skipped.
  it('does not read a --repo value as the subcommand', () => {
    const repo = createRepo();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(() => runPatternsProposals(repo, ['--repo', 'promote', '--proposal', 'p-1', '--target', 'story'], { format: 'json', quiet: false })).toThrow('cross-repo-candidates.json');
  });

  it('requires --repo for a story promotion', () => {
    const repo = createRepo();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(runPatternsProposals(repo, ['promote', '--proposal', 'p-1', '--target', 'story'], { format: 'json', quiet: false })).toBe(ExitCode.Failure);
    expect(JSON.parse(String(logSpy.mock.calls.at(-1)?.[0]))).toMatchObject({ error: 'Story promotion requires --repo <repo-id>.' });
  });
});
