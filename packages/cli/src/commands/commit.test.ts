import { describe, expect, it, vi } from 'vitest';
import { ExitCode } from '../lib/cliContract.js';
import { listRegisteredCommands } from './index.js';

const spawnSyncMock = vi.fn();

vi.mock('node:child_process', () => ({
  spawnSync: (...args: unknown[]) => spawnSyncMock(...args)
}));

describe('runCommit', () => {
  it('runs release sync, stages all, and passes through git commit args', async () => {
    const { runCommit } = await import('./commit.js');
    spawnSyncMock.mockReturnValue({ status: 0 });

    const exitCode = await runCommit('/repo', ['-m', 'test commit'], { format: 'text', quiet: false });

    expect(exitCode).toBe(ExitCode.Success);
    expect(spawnSyncMock).toHaveBeenNthCalledWith(1, process.execPath, [process.argv[1], 'release', 'sync'], { cwd: '/repo', stdio: 'inherit' });
    expect(spawnSyncMock).toHaveBeenNthCalledWith(2, 'git', ['add', '-A'], { cwd: '/repo', stdio: 'inherit' });
    expect(spawnSyncMock).toHaveBeenNthCalledWith(3, 'git', ['commit', '-m', 'test commit'], { cwd: '/repo', stdio: 'inherit' });
  });

  it('returns failure when release sync fails', async () => {
    const { runCommit } = await import('./commit.js');
    spawnSyncMock.mockReset();
    spawnSyncMock.mockReturnValueOnce({ status: 1 });

    const exitCode = await runCommit('/repo', ['-m', 'test commit'], { format: 'text', quiet: false });
    expect(exitCode).toBe(ExitCode.Failure);
    expect(spawnSyncMock).toHaveBeenCalledTimes(1);
  });

  it('keeps Playbook-only global flags out of git commit', async () => {
    const { runCommit } = await import('./commit.js');
    spawnSyncMock.mockReset();
    spawnSyncMock.mockReturnValue({ status: 0 });

    const exitCode = await runCommit(
      '/repo',
      ['--json', '-m', 'test commit', '--ci', '--format', 'json', '--explain', '--out', 'x.json', '--quiet'],
      { format: 'json', quiet: true }
    );

    expect(exitCode).toBe(ExitCode.Success);
    // --quiet is a real git commit flag with the same meaning, so it still reaches git.
    expect(spawnSyncMock).toHaveBeenNthCalledWith(3, 'git', ['commit', '-m', 'test commit', '--quiet'], { cwd: '/repo', stdio: 'inherit' });
  });

  it('keeps a git option value that looks like a Playbook flag', async () => {
    const { toGitCommitArgs } = await import('./commit.js');
    expect(toGitCommitArgs(['-m', '--json', '--json', '--author', '--ci <a@b.c>'])).toEqual(['-m', '--json', '--author', '--ci <a@b.c>']);
  });

  it('drops git option values before Playbook reads its own flags', async () => {
    const { withoutGitOptionValues } = await import('./commit.js');
    expect(withoutGitOptionValues(['-m', '--json', '--ci', '--message', '--help', '--author', '-h <a@b.c>', '--explain'])).toEqual(['--ci', '--explain']);
  });

  // Only standalone value options were recognised, so `-am "--json"` turned on JSON mode and git lost its message.
  it.each([
    [['-am', '--json'], ['-am', '--json'], []],
    [['-sm', '--out', 'x'], ['-sm', '--out', 'x'], ['x']],
    [['-m--json'], ['-m--json'], []],
    [['-m"--json"'], ['-m"--json"'], []],
    [['--message=--json'], ['--message=--json'], []],
    [['-aF', '--help'], ['-aF', '--help'], []],
    [['-C', '--ci'], ['-C', '--ci'], []],
    [['-vc', '--explain'], ['-vc', '--explain'], []],
    [['-qt', '--format', 'json'], ['-qt', '--format', 'json'], ['json']],
    [['-m', 'msg', '--', '--json', '--out', 'x', '--format=json'], ['-m', 'msg', '--', '--json', '--out', 'x', '--format=json'], []],
    // -S and -u take an optional value only when attached: `-Sm` is key "m", so the next --json is a Playbook flag.
    [['-Sm', '--json'], ['-Sm'], ['-Sm', '--json']],
    [['-uno', '--json', '-m', 'msg'], ['-uno', '-m', 'msg'], ['-uno', '--json']]
  ])('git gets %j unchanged where it holds a value or a pathspec', async (commitArgs, gitArgs, flagArgs) => {
    const { toGitCommitArgs, withoutGitOptionValues } = await import('./commit.js');
    expect(toGitCommitArgs(commitArgs)).toEqual(gitArgs);
    expect(withoutGitOptionValues(commitArgs)).toEqual(flagArgs);
  });

  // git accepts any unambiguous prefix of a long option (`--mess` is `--message`); only full names were recognised,
  // so `--mess "--json"` turned on JSON mode and git lost its message.
  it.each([
    [['--mess', '--json'], ['--mess', '--json'], []],
    [['--mess=--json'], ['--mess=--json'], []],
    [['--auth', '--ci <a@b.c>', '--json'], ['--auth', '--ci <a@b.c>'], ['--json']],
    [['--fix', '--explain', '-m', 'x'], ['--fix', '--explain', '-m', 'x'], []],
    [['--pathspec-from', '--out'], ['--pathspec-from', '--out'], []],
    // Ambiguous between a value option and a flag (`--date` / `--dry-run`): git rejects the command, so the next argument stays git's.
    [['--d', '--json'], ['--d', '--json'], []],
    // Exact flag names and prefixes of flags only take no value, so a Playbook flag after them is still Playbook's.
    [['--amend', '--json', '-m', 'x'], ['--amend', '-m', 'x'], ['--amend', '--json']],
    [['--no-mess', '--json'], ['--no-mess'], ['--no-mess', '--json']],
    [['--al', '--ci'], ['--al'], ['--al', '--ci']]
  ])('reads abbreviated git long option %j the way git does', async (commitArgs, gitArgs, flagArgs) => {
    const { toGitCommitArgs, withoutGitOptionValues } = await import('./commit.js');
    expect(toGitCommitArgs(commitArgs)).toEqual(gitArgs);
    expect(withoutGitOptionValues(commitArgs)).toEqual(flagArgs);
  });

  it('passes a short-cluster message that looks like a Playbook flag to git (runner)', async () => {
    const { runCommit } = await import('./commit.js');
    spawnSyncMock.mockReset();
    spawnSyncMock.mockReturnValue({ status: 0 });

    const exitCode = await runCommit('/repo', ['-am', '--json', '--', '--out'], { format: 'text', quiet: false });

    expect(exitCode).toBe(ExitCode.Success);
    expect(spawnSyncMock).toHaveBeenNthCalledWith(3, 'git', ['commit', '-am', '--json', '--', '--out'], { cwd: '/repo', stdio: 'inherit' });
  });

  it('reports a child that could not start instead of failing silently', async () => {
    const { runCommit } = await import('./commit.js');
    spawnSyncMock.mockReset();
    spawnSyncMock
      .mockReturnValueOnce({ status: 0 })
      .mockReturnValueOnce({ status: null, error: Object.assign(new Error('spawnSync git ENOENT'), { code: 'ENOENT' }) });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const exitCode = await runCommit('/repo', ['-m', 'test commit'], { format: 'text', quiet: false });

    expect(exitCode).toBe(ExitCode.Failure);
    expect(spawnSyncMock).toHaveBeenCalledTimes(2);
    expect(errorSpy.mock.calls.flat().join('\n')).toContain('could not start git: spawnSync git ENOENT');
    errorSpy.mockRestore();
  });

  it('registers commit command', () => {
    const command = listRegisteredCommands().find((entry) => entry.name === 'commit');
    expect(command).toBeDefined();
    expect(command?.description).toContain('release sync');
  });
});

