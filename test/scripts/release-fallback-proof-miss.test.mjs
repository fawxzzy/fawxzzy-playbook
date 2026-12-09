import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isExpectedPackageMiss } from '../../scripts/release-fallback-proof.mjs';

const scriptPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'release-fallback-proof.mjs');

// The negative check must prove the registry said "no such package/version", not merely that npm failed.
test('package-miss check passes only on a registry not-found answer', () => {
  assert.equal(isExpectedPackageMiss({ ok: false, stdout: '', stderr: 'npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/@fawxzzy%2fplaybook-cli' }), true);
  assert.equal(isExpectedPackageMiss({ ok: false, stdout: '', stderr: 'npm error code ETARGET\nnpm error notarget No matching version found for @fawxzzy/playbook-cli@9999.0.0.' }), true);
});

test('package-miss check fails when npm failed for another reason (network down, auth, crash)', () => {
  assert.equal(isExpectedPackageMiss({ ok: false, stdout: '', stderr: 'npm error code ENOTFOUND\nnpm error network request to https://registry.npmjs.org failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org' }), false);
  assert.equal(isExpectedPackageMiss({ ok: false, stdout: '', stderr: 'npm error code ETIMEDOUT' }), false);
  assert.equal(isExpectedPackageMiss({ ok: false, stdout: '', stderr: 'npm error code E401\nnpm error 401 Unauthorized' }), false);
  assert.equal(isExpectedPackageMiss({ ok: false, status: null, errorCode: 'ENOENT', stdout: '', stderr: '' }), false);
});

test('package-miss check fails when the install unexpectedly succeeded', () => {
  assert.equal(isExpectedPackageMiss({ ok: true, stdout: 'added 1 package', stderr: '' }), false);
});

test('release-fallback-proof removes its temp dir when the proof throws', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'fallback-proof-leak-'));
  const tempDir = path.join(root, 'temp');
  mkdirSync(tempDir);
  const notADir = path.join(root, 'consumer-is-a-file');
  writeFileSync(notADir, 'x');
  try {
    const result = spawnSync(
      process.execPath,
      [scriptPath, '--version', '0.0.0', '--asset-path', path.join(root, 'missing.tgz'), '--consumer-repo', notADir],
      { encoding: 'utf8', env: { ...process.env, TEMP: tempDir, TMP: tempDir, TMPDIR: tempDir } }
    );
    assert.equal(result.status, 1, result.stderr);
    assert.deepEqual(readdirSync(tempDir).filter((entry) => entry.startsWith('playbook-release-fallback-proof-')), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
