import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';

vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  execFileSync: vi.fn(() => '')
}));

import { SUBPROCESS_MAX_BUFFER, collectScmContext } from '../src/index.js';

// Node's default 1 MB maxBuffer killed git with ENOBUFS on a large diff, and tryGitRaw swallowed the error, so a big
// change set read as "no changes".
describe('git captures', () => {
  it('exports the shared 64 MiB subprocess buffer', () => {
    expect(SUBPROCESS_MAX_BUFFER).toBe(64 * 1024 * 1024);
  });

  it('caps every collectScmContext git call at the shared buffer instead of the 1 MB default', () => {
    collectScmContext(os.tmpdir());

    const calls = vi.mocked(execFileSync).mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call[2]).toEqual(expect.objectContaining({ maxBuffer: 64 * 1024 * 1024 }));
    }
  });
});
