import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run as execRunnerRun, shouldUseCmd } from '../../scripts/exec-runner.mjs';
import {
  CONSUMER_PLAYBOOK_NPX_ARGS,
  createSpawnInvocation,
  resolveCommand,
  run as fallbackProofRun
} from '../../scripts/release-fallback-proof.mjs';

const IS_WINDOWS = process.platform === 'win32';
const WINDOWS_SHELL = process.env.ComSpec || 'cmd.exe';
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const withSpacedFixture = (fn) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook shim spawn '));
  const fixtureDir = path.join(root, 'consumer dir');
  fs.mkdirSync(fixtureDir, { recursive: true });
  fs.writeFileSync(path.join(fixtureDir, 'package.json'), JSON.stringify({ name: 'shim-spawn-fixture', version: '0.0.0' }), 'utf8');
  try {
    return fn(fixtureDir);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
};

test('release-fallback-proof builds one quoted, ^-escaped cmd line for Windows npm (verbatim, no Node re-quoting)', () => {
  const tarball = 'C:\\Users\\a b\\dist\\playbook-cli-1.0.0.tgz';
  assert.deepEqual(createSpawnInvocation('npm.cmd', ['install', '--no-save', tarball], 'win32'), {
    spawnCommand: WINDOWS_SHELL,
    spawnArgs: ['/d', '/s', '/c', '"npm.cmd ^^^"install^^^" ^^^"--no-save^^^" ^^^"C:\\Users\\a^^^ b\\dist\\playbook-cli-1.0.0.tgz^^^""'],
    spawnOptions: { windowsVerbatimArguments: true },
    command: `npm.cmd install --no-save ${tarball}`
  });
});

test('release-fallback-proof never runs an unscoped npx that could download the unrelated `playbook` package', () => {
  assert.equal(CONSUMER_PLAYBOOK_NPX_ARGS[0], '--no-install');
  assert.deepEqual(CONSUMER_PLAYBOOK_NPX_ARGS, ['--no-install', 'playbook']);
});

test('exec-runner routes npm and npx through cmd on Windows only', () => {
  assert.equal(shouldUseCmd('npm'), IS_WINDOWS);
  assert.equal(shouldUseCmd('npx'), IS_WINDOWS);
  assert.equal(shouldUseCmd('node'), false);
});

test('release-fallback-proof npm reaches a spaced, backslashed Windows path intact', { skip: !IS_WINDOWS }, () => {
  withSpacedFixture((fixtureDir) => {
    const result = fallbackProofRun(resolveCommand('npm'), ['pkg', 'get', 'name', '--prefix', fixtureDir], fixtureDir);
    assert.equal(result.ok, true, `${result.stderr ?? ''}${result.errorMessage ?? ''}`);
    assert.equal(JSON.parse(result.stdout), 'shim-spawn-fixture');
  });
});

test('exec-runner npm and pnpm reach a spaced, backslashed Windows path intact', { skip: !IS_WINDOWS }, () => {
  withSpacedFixture((fixtureDir) => {
    assert.equal(JSON.parse(execRunnerRun('npm', ['pkg', 'get', 'name', '--prefix', fixtureDir])), 'shim-spawn-fixture');
    // Last line only: some pnpm shims echo the command line first.
    assert.equal(execRunnerRun('pnpm', ['--dir', fixtureDir, 'exec', 'node', '-p', 'process.cwd()']).trim().split(/\r?\n/).at(-1), fixtureDir);
  });
});

// The shim must be resolved from the PATH the child gets (options.env), not the parent's process.env.
test('exec-runner resolves a Windows shim from the PATH passed in options.env', { skip: !IS_WINDOWS }, () => {
  const shimDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook exec-runner env '));
  try {
    fs.writeFileSync(path.join(shimDir, 'pnpm.cmd'), '@echo stub-pnpm %*\r\n', 'utf8');
    const output = execRunnerRun('pnpm', ['hello'], { env: { PATH: `${shimDir};${process.env.SystemRoot ?? 'C:\\Windows'}\\System32` } });
    assert.match(output, /stub-pnpm\s+"?hello"?/);
  } finally {
    fs.rmSync(shimDir, { recursive: true, force: true });
  }
});

// Pattern guard: a bare package-manager name is a .cmd shim on Windows, so spawning it without a shell (or ComSpec) is ENOENT.
test('no script or CLI shell module spawns a bare package-manager shim without a shell', () => {
  const roots = ['scripts', 'packages/cli/src', 'packages/cli/scripts', 'packages/cli-wrapper/bin', 'packages/node/src'];
  const allowed = new Map([
    // Non-Windows branch; the win32 branch above it goes through ComSpec.
    ['scripts/pack-release-fallback-asset.mjs', 1]
  ]);
  const pattern = /\b(?:spawnSync|spawn|execFileSync|execFile)\(\s*['"`](?:pnpm|npm|npx|yarn|corepack)['"`]/g;
  // Node >=20.12 refuses to spawn a `.cmd` without a shell (EINVAL), so a file naming one must also use a shell or ComSpec.
  const cmdShimLiteral = /['"`](?:pnpm|npm|npx|yarn|corepack)\.cmd['"`]/;
  const shellRoute = /\bshell\s*:|ComSpec|COMSPEC|WINDOWS_SHELL/;
  const files = [];
  const walk = (relative) => {
    const absolute = path.join(repoRoot, relative);
    if (!fs.existsSync(absolute)) return;
    if (fs.statSync(absolute).isFile()) {
      files.push(relative);
      return;
    }
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      walk(`${relative}/${entry.name}`);
    }
  };
  roots.forEach(walk);

  const offenders = files
    .filter((file) => /\.(?:m?js|cjs|ts)$/.test(file) && !/\.test\.(?:m?js|ts)$/.test(file))
    .flatMap((file) => {
      const source = fs.readFileSync(path.join(repoRoot, file), 'utf8');
      const hits = [...source.matchAll(pattern)].filter((match) => !/\bshell\s*:/.test(source.slice(match.index, match.index + 300))).length;
      const bareCmdShim = cmdShimLiteral.test(source) && !shellRoute.test(source);
      return [
        ...(hits > (allowed.get(file) ?? 0) ? [`${file} (${hits})`] : []),
        ...(bareCmdShim ? [`${file} (.cmd without shell)`] : [])
      ];
    });

  assert.deepEqual(offenders, []);
});
