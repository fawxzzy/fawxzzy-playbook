import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExitCode } from '../lib/cliContract.js';

const { runArchitectureAudit } = vi.hoisted(() => ({ runArchitectureAudit: vi.fn() }));

vi.mock('@zachariahredfield/playbook-core', () => ({ runArchitectureAudit }));

import { runAuditArchitecture } from './auditArchitecture.js';

describe('runAuditArchitecture', () => {
  let log: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    runArchitectureAudit.mockReset().mockReturnValue({ summary: { pass: 1, warn: 0, fail: 0 }, audits: [], nextActions: [] });
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    log.mockRestore();
  });

  it('reads the subcommand after a global option value (`--format json architecture`)', async () => {
    const exitCode = await runAuditArchitecture('/repo', ['--format', 'json', 'architecture'], { format: 'json', quiet: false });

    expect(exitCode).toBe(ExitCode.Success);
    expect(runArchitectureAudit).toHaveBeenCalledWith('/repo');
    expect(JSON.parse(String(log.mock.calls[0]?.[0])).summary.fail).toBe(0);
  });

  it('fails on any other subcommand without running the audit', async () => {
    const exitCode = await runAuditArchitecture('/repo', ['nope'], { format: 'json', quiet: true });

    expect(exitCode).toBe(ExitCode.Failure);
    expect(runArchitectureAudit).not.toHaveBeenCalled();
  });
});
