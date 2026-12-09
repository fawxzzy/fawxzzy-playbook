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

