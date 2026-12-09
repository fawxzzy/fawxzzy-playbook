import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const proxyPath = path.join(repoRoot, 'scripts', 'playbook-cli-proxy.mjs');
const cliBuilt = fs.existsSync(path.join(repoRoot, 'packages', 'cli', 'dist', 'main.js'));

// The proxy used to run `pnpm playbook`: pnpm runs the package script through cmd.exe on Windows, which expanded
// `%VAR%` inside a forwarded argument even after the shim hop escaped it. Every argument must reach the CLI verbatim.
test('playbook-cli-proxy forwards %, &, ^ and | arguments to the CLI verbatim', { skip: !cliBuilt && 'packages/cli/dist not built' }, () => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook proxy target '));
  try {
    spawnSync('git', ['init', '-q'], { cwd: target });
    const question = 'a & b 50% of %PLAYBOOK_PROXY_PROBE% ^caret | pipe';
    const result = spawnSync(process.execPath, [proxyPath, 'ask', question, '--json'], {
      cwd: target,
      encoding: 'utf8',
      env: { ...process.env, PLAYBOOK_PROXY_PROBE: 'expanded' }
    });
    const payload = JSON.parse(result.stdout);

    assert.equal(payload.question, question, result.stderr);
  } finally {
    fs.rmSync(target, { recursive: true, force: true });
  }
});
