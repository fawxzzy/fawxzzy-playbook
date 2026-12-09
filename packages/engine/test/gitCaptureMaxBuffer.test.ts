import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  execFileSync: vi.fn(() => '')
}));

import { SUBPROCESS_MAX_BUFFER as CORE_MAX_BUFFER } from '@zachariahredfield/playbook-core';
import { SUBPROCESS_MAX_BUFFER } from '../src/util/subprocess.js';
import { getChangedFileStatuses, getChangedFiles, getWorkingTreeChangedFiles } from '../src/git/diff.js';
import { readChangedFiles } from '../src/release/index.js';
import { collectGitChangelogChanges } from '../src/release/changelog/gitCollector.js';

const expectEveryCallCapped = (): void => {
  const calls = vi.mocked(execFileSync).mock.calls;
  expect(calls.length).toBeGreaterThan(0);
  for (const call of calls) {
    expect(call[2]).toEqual(expect.objectContaining({ maxBuffer: 64 * 1024 * 1024 }));
  }
};

afterEach(() => {
  vi.mocked(execFileSync).mockClear();
});

// Node's default 1 MB maxBuffer killed git with ENOBUFS once a diff listing passed 1 MB.
describe('engine git captures', () => {
  it('uses the one subprocess buffer constant defined in core', () => {
    expect(SUBPROCESS_MAX_BUFFER).toBe(CORE_MAX_BUFFER);
    expect(SUBPROCESS_MAX_BUFFER).toBe(64 * 1024 * 1024);
  });

  it.each([
    ['getChangedFiles', () => getChangedFiles(os.tmpdir(), 'abc123')],
    ['getChangedFileStatuses', () => getChangedFileStatuses(os.tmpdir(), 'abc123')],
    ['getWorkingTreeChangedFiles', () => getWorkingTreeChangedFiles(os.tmpdir(), 'abc123')],
    ['release readChangedFiles', () => readChangedFiles(os.tmpdir(), 'abc123')],
    ['collectGitChangelogChanges', () => collectGitChangelogChanges(os.tmpdir(), { baseRef: 'abc123' })]
  ])('%s caps git output at the shared buffer', (_name, run) => {
    run();
    expectEveryCallCapped();
  });
});
