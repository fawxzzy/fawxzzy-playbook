import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExitCode } from '../../lib/cliContract.js';

const engine = vi.hoisted(() => ({
  readSecurityBaselineArtifact: vi.fn(),
  showSecurityBaselineForPackage: vi.fn(),
  summarizeSecurityBaseline: vi.fn()
}));

vi.mock('@zachariahredfield/playbook-engine', () => engine);

import { runSecurityBaseline } from './baseline.js';

const json = { format: 'json' as const, quiet: false };

describe('runSecurityBaseline', () => {
  let log: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    engine.summarizeSecurityBaseline.mockReset().mockReturnValue({ total: 0 });
    engine.showSecurityBaselineForPackage.mockReset().mockReturnValue({ findings: [] });
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    log.mockRestore();
  });

  it('reads the subcommand after a global option value (`--format json summary`)', async () => {
    const exitCode = await runSecurityBaseline('/repo', ['--format', 'json', 'summary'], json);

    expect(exitCode).toBe(ExitCode.Success);
    expect(engine.summarizeSecurityBaseline).toHaveBeenCalledWith('/repo');
  });

  it('reads the package after a global option value (`show --format json <package>`)', async () => {
    const exitCode = await runSecurityBaseline('/repo', ['show', '--format', 'json', 'left-pad'], json);

    expect(exitCode).toBe(ExitCode.Success);
    expect(engine.showSecurityBaselineForPackage).toHaveBeenCalledWith('/repo', 'left-pad');
    expect(JSON.parse(String(log.mock.calls[0]?.[0])).package).toBe('left-pad');
  });

  it('rejects an unknown subcommand', async () => {
    const exitCode = await runSecurityBaseline('/repo', ['nope'], json);

    expect(exitCode).toBe(ExitCode.Failure);
    expect(JSON.parse(String(log.mock.calls[0]?.[0])).error).toContain('unsupported subcommand');
  });
});
