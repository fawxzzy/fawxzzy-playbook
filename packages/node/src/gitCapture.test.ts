import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';

vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  execFileSync: vi.fn(() => '')
}));

import { createNodeContext } from './index.js';

// Node's default 1 MB maxBuffer killed git with ENOBUFS on a large diff, and the catch turned that into "no changes".
describe('node context git captures', () => {
  it('caps every git call at 64 MiB instead of the 1 MB default', () => {
    const context = createNodeContext({ cwd: os.tmpdir() });
    context.resolveDiffBase();
    context.getChangedFiles('abc123');

    const calls = vi.mocked(execFileSync).mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call[2]).toEqual(expect.objectContaining({ maxBuffer: 64 * 1024 * 1024 }));
    }
  });
});
