import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExitCode } from '../../lib/cliContract.js';
import { runArchitecture } from './verify.js';

describe('runArchitecture', () => {
  let log: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    log.mockRestore();
    error.mockRestore();
  });

  it('does not read a global option value as the subcommand (`--format json` alone prints usage)', async () => {
    const exitCode = await runArchitecture(process.cwd(), ['--format', 'json'], { format: 'text', quiet: false });

    expect(exitCode).toBe(ExitCode.Failure);
    expect(String(log.mock.calls[0]?.[0])).toContain('Usage: playbook architecture verify');
    expect(error).not.toHaveBeenCalled();
  });

  it('rejects an unknown subcommand', async () => {
    const exitCode = await runArchitecture(process.cwd(), ['nope'], { format: 'text', quiet: false });

    expect(exitCode).toBe(ExitCode.Failure);
    expect(String(error.mock.calls[0]?.[0])).toContain('unsupported subcommand');
  });
});
