const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isArtifactEnvelope, unwrapArtifactEnvelope, readArtifactJsonIfExists } = require('./artifact-envelope.cjs');

const envelope = { artifact: 'playbook.artifact', version: 1, generated_at: '2026-12-10T00:00:00.000Z', checksum: 'x', data: { failureLayer: 'product_failure' } };

test('unwrapArtifactEnvelope returns the command result inside a --out envelope', () => {
  assert.equal(isArtifactEnvelope(envelope), true);
  assert.deepEqual(unwrapArtifactEnvelope(envelope), { failureLayer: 'product_failure' });
});

test('unwrapArtifactEnvelope leaves bare results alone, including ones with artifact or data keys', () => {
  const bare = { failureLayer: 'infra_failure' };
  const lookalike = { artifact: 'release-plan', data: { packages: [] }, packages: [] };
  assert.equal(unwrapArtifactEnvelope(bare), bare);
  assert.equal(unwrapArtifactEnvelope(lookalike), lookalike);
  assert.equal(unwrapArtifactEnvelope(null), null);
  assert.equal(unwrapArtifactEnvelope({ ...envelope, data: [1] }).data[0], 1);
});

test('readArtifactJsonIfExists unwraps files and returns null for a missing path', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'artifact-envelope-'));
  const file = path.join(dir, 'test-triage.json');
  fs.writeFileSync(file, JSON.stringify(envelope), 'utf8');
  assert.deepEqual(readArtifactJsonIfExists(file), { failureLayer: 'product_failure' });
  assert.equal(readArtifactJsonIfExists(path.join(dir, 'missing.json')), null);
  assert.equal(readArtifactJsonIfExists(undefined), null);
});
