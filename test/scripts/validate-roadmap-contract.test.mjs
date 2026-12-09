import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'validate-roadmap-contract.mjs');

const runOnRoadmap = (features) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-roadmap-contract-'));
  try {
    fs.mkdirSync(path.join(root, 'docs', 'roadmap'), { recursive: true });
    fs.mkdirSync(path.join(root, 'docs', 'contracts'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs', 'roadmap', 'ROADMAP.json'), JSON.stringify({ schemaVersion: '1.0', features }));
    fs.writeFileSync(path.join(root, 'docs', 'contracts', 'command-truth.json'), JSON.stringify({ commandTruth: [{ name: 'verify' }] }));
    return spawnSync(process.execPath, [scriptPath], { cwd: root, encoding: 'utf8' });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
};

const feature = (overrides) => ({
  feature_id: 'PB-V1-TEST',
  version: 'v1',
  title: 'Test',
  goal: 'Test',
  commands: [],
  contracts: [],
  tests: [],
  docs: [],
  dependencies: [],
  package_ownership: [],
  verification_commands: [],
  status: 'planned',
  ...overrides
});

// A non-array list field was reported and then iterated, so the script died with a TypeError stack trace.
test('a non-array list field is reported as a contract error, not a TypeError crash', () => {
  const result = runOnRoadmap([feature({ commands: 'verify', package_ownership: 'cli' })]);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /roadmap-contract: features\[0\]\.commands must be an array/);
  assert.match(result.stderr, /roadmap-contract: features\[0\]\.package_ownership must be an array/);
  assert.doesNotMatch(result.stderr, /TypeError/);
});

test('a non-object feature entry is reported, not a TypeError crash', () => {
  const result = runOnRoadmap([null, feature({})]);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /roadmap-contract: features\[0\] must be an object/);
  assert.doesNotMatch(result.stderr, /TypeError/);
});

test('a valid planned feature passes', () => {
  const result = runOnRoadmap([feature({})]);

  assert.equal(result.status, 0, result.stderr);
});
