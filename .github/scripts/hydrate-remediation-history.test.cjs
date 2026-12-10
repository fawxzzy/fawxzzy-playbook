const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readHistoryJson, writeHistoryJson } = require('./hydrate-remediation-history.cjs');

// Needs the built engine (CI builds before `pnpm test`), the same reader and writer the CLI uses.
const engine = require(path.join(__dirname, '..', '..', 'packages', 'engine', 'dist', 'index.js'));

const history = {
  schemaVersion: '1.0',
  kind: 'test-autofix-remediation-history',
  generatedAt: '1970-01-01T00:00:00.000Z',
  runs: [{ run_id: 'test-autofix-run-0001', failure_signatures: ['sig-a'] }],
};

const tempFile = (contents) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hydrate-history-')), 'test-autofix-history.json');
  if (contents !== undefined) fs.writeFileSync(file, JSON.stringify(contents), 'utf8');
  return file;
};

const runCount = (file) => engine.normalizeRemediationHistoryArtifact(readHistoryJson(file)).runs.length;

test('readHistoryJson reads a --out envelope (what test-autofix writes)', () => {
  const envelope = { artifact: 'playbook.artifact', version: 1, generated_at: '2026-12-10T00:00:00.000Z', checksum: 'x', data: history };
  assert.equal(runCount(tempFile(envelope)), 1);
});

test('readHistoryJson reads the bare { data } wrapper this script wrote before 2026-12-10 (older CI artifacts)', () => {
  assert.equal(runCount(tempFile({ data: history })), 1);
});

test('readHistoryJson reads a bare history', () => {
  assert.equal(runCount(tempFile(history)), 1);
});

test('a history this script writes reads back here, in test-autofix and in remediation-status', () => {
  const file = tempFile();
  writeHistoryJson(engine, file, history);
  assert.equal(runCount(file), 1);
  // remediation-status reads with engine readArtifactJson, which checks the envelope checksum.
  assert.equal(engine.readArtifactJson(file).runs.length, 1);
  // test-autofix's own reader takes `data` when the file has it.
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(engine.normalizeRemediationHistoryArtifact(parsed.data).runs.length, 1);
});
