import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../../scripts/exec-runner.mjs';
import { installFromTarballs } from '../../scripts/pack-smoke.mjs';

const withEnv = (overrides, fn) => {
  const previous = Object.fromEntries(Object.keys(overrides).map((key) => [key, process.env[key]]));
  Object.assign(process.env, overrides);
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};

test('pack-smoke fails when the consumer npm install fails instead of passing on a tar-extract fallback', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-pack-smoke-install-'));
  try {
    const packageDir = path.join(root, 'pkg');
    const projectDir = path.join(root, 'project');
    fs.mkdirSync(packageDir, { recursive: true });
    fs.mkdirSync(projectDir, { recursive: true });
    // An unpublished dependency: a real consumer `npm install` of this tarball fails, while tar extraction would still succeed.
    fs.writeFileSync(
      path.join(packageDir, 'package.json'),
      JSON.stringify({ name: 'pack-smoke-fixture', version: '1.0.0', dependencies: { '@playbook-unpublished/never-published': '9.9.9' } }),
      'utf8'
    );
    fs.writeFileSync(path.join(projectDir, 'package.json'), JSON.stringify({ name: 'pack-smoke-consumer', private: true, version: '1.0.0' }), 'utf8');
    const tarballName = run('npm', ['pack', '--silent', '--pack-destination', root], { cwd: packageDir }).trim().split(/\r?\n/).at(-1);
    const tarballPath = path.join(root, tarballName);
    assert.ok(fs.existsSync(tarballPath), `fixture tarball missing: ${tarballPath}`);

    // Unreachable registry without retries: the install fails fast and offline-safe.
    withEnv({ npm_config_registry: 'http://127.0.0.1:9/', npm_config_fetch_retries: '0' }, () => {
      // The failure must be the npm install itself, not a later step of a fallback path.
      assert.throws(() => installFromTarballs(projectDir, [tarballPath]), /npm install/);
    });
    assert.equal(fs.existsSync(path.join(projectDir, 'node_modules', 'pack-smoke-fixture', 'package.json')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
