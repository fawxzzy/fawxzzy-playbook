import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const scriptPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'sync-pr-metadata.mjs');

// PATH holds only node's folder, so a real `gh` can never run from this test.
const runSync = (args) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-sync-pr-metadata-'));
  try {
    fs.mkdirSync(path.join(root, '.playbook'));
    fs.writeFileSync(
      path.join(root, '.playbook', 'pr-metadata.json'),
      JSON.stringify({ suggestedTitle: 'feat: stale title', suggestedBodySnippet: 'stale body' })
    );
    return spawnSync(process.execPath, [scriptPath, ...args], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, PATH: path.dirname(process.execPath), Path: path.dirname(process.execPath) }
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
};

// `gh pr edit` with no PR number edits the current branch's PR, so committed metadata from an earlier
// branch overwrote the title and body of whatever PR the branch had.
test('does nothing without an explicit PR number', () => {
  const result = runSync([]);

  assert.equal(result.status, 0);
  assert.match(result.stderr, /sync-pr-metadata: warning: pass the PR number/);
  assert.doesNotMatch(result.stderr, /unable to update PR metadata via gh/);
});

test('rejects a PR number that is not a positive integer', () => {
  const result = runSync(['main']);

  assert.equal(result.status, 0);
  assert.match(result.stderr, /sync-pr-metadata: warning: pass the PR number/);
});

// `pnpm pr:sync-metadata -- 42` can hand the script a literal `--` before the number; it used to be read as the PR
// number and the run became a warn-and-exit-0 no-op.
test('parsePrNumberArg skips a leading -- separator', async () => {
  const { parsePrNumberArg } = await import(pathToFileURL(scriptPath).href);

  assert.equal(parsePrNumberArg(['42']), '42');
  assert.equal(parsePrNumberArg(['--', '42']), '42');
  assert.equal(parsePrNumberArg(['--']), undefined);
  assert.equal(parsePrNumberArg([]), undefined);
  assert.equal(parsePrNumberArg(['main']), undefined);
  assert.equal(parsePrNumberArg(['0']), undefined);
  assert.equal(parsePrNumberArg(['--', '--', '42']), undefined);
});

test('importing the script for its parser never runs the sync', async () => {
  const before = process.exitCode;
  await import(`${pathToFileURL(scriptPath).href}?probe=${Date.now()}`);
  assert.equal(process.exitCode, before);
});

test('targets the named PR after a leading -- separator', () => {
  const result = runSync(['--', '42']);

  assert.equal(result.status, 0);
  assert.match(result.stderr, /unable to update PR #42 metadata via gh/);
});

test('targets the named PR when a number is given', () => {
  const result = runSync(['42']);

  // gh is not on PATH here, so the edit itself fails and degrades to a warning.
  assert.equal(result.status, 0);
  assert.match(result.stderr, /unable to update PR #42 metadata via gh/);
});
