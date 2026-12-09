import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSpawnPlan, escapeCmdArgument, resolveWindowsCommand } from '../../scripts/windows-spawn.mjs';
import { run as execRunnerRun } from '../../scripts/exec-runner.mjs';
import { createSpawnInvocation, run as fallbackProofRun } from '../../scripts/release-fallback-proof.mjs';
import { run as demoRun } from '../../scripts/demo-repo-utils.mjs';

const IS_WINDOWS = process.platform === 'win32';

// cmd metacharacters, spaces, quotes and trailing backslashes: every one must reach the program as exactly one argv entry.
const HOSTILE_ARGS = ['plain', 'a b', 'a&b', 'x|y', '100%', '%PATH%', 'caret^', 'q"uote', 'trail\\', 'C:\\a b\\', '<in>', '(p)', '!bang!', ''];

const withEchoShim = (fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook spawn shim '));
  fs.writeFileSync(path.join(dir, 'echo-args.js'), 'console.log(JSON.stringify(process.argv.slice(2)))');
  fs.writeFileSync(path.join(dir, 'echoargs.cmd'), '@node "%~dp0echo-args.js" %*\r\n');
  try {
    return fn(dir, path.join(dir, 'echoargs.cmd'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

test('createSpawnPlan leaves non-Windows commands as a plain argv spawn', () => {
  assert.deepEqual(createSpawnPlan('pnpm', ['a&b'], { platform: 'linux' }), { file: 'pnpm', args: ['a&b'], options: {} });
});

test('createSpawnPlan spawns a resolved Windows .exe directly, without cmd', () => {
  assert.deepEqual(createSpawnPlan('C:\\tools\\tar.exe', ['a&b'], { platform: 'win32', env: {} }), {
    file: 'C:\\tools\\tar.exe',
    args: ['a&b'],
    options: {}
  });
});

test('createSpawnPlan routes a Windows .cmd shim through cmd with one verbatim, escaped line', () => {
  const plan = createSpawnPlan('C:\\bin\\tool.cmd', ['a&b', '100%'], { platform: 'win32', env: {}, comspec: 'cmd.exe' });
  assert.equal(plan.file, 'cmd.exe');
  assert.deepEqual(plan.options, { windowsVerbatimArguments: true });
  assert.deepEqual(plan.args, ['/d', '/s', '/c', `"C:\\bin\\tool.cmd ${escapeCmdArgument('a&b', true)} ${escapeCmdArgument('100%', true)}"`]);
  assert.equal(escapeCmdArgument('a&b', false), '^"a^&b^"');
});

// The lookup builds Windows paths (path.win32), so these two tests name a Windows folder and answer the "does this
// file exist" question themselves: they run the same on the Linux CI runner and on Windows. The real-disk lookup is
// covered by the Windows-only shim tests below.
const SHIM_DIR = 'C:\\playbook spawn shim';
const SHIM_FILE = `${SHIM_DIR}\\echoargs.cmd`;
const shimExists = (candidate) => candidate.toLowerCase() === SHIM_FILE.toLowerCase();

test('resolveWindowsCommand finds a bare name on PATH x PATHEXT and keeps explicit paths', () => {
  assert.equal(resolveWindowsCommand('echoargs', { PATH: SHIM_DIR, PATHEXT: '.EXE;.CMD' }, shimExists).toLowerCase(), SHIM_FILE.toLowerCase());
  assert.equal(resolveWindowsCommand('missing-tool', { PATH: SHIM_DIR, PATHEXT: '.CMD' }, shimExists), 'missing-tool');
  assert.equal(resolveWindowsCommand(SHIM_FILE, { PATH: '' }, shimExists), SHIM_FILE);
});

// `{ ...process.env, PATH: x }` on Windows keeps the inherited `Path` key next to the new `PATH`. A child process
// gets the key that sorts first (`PATH`), so resolution must read that one too, not whichever key came first.
test('resolveWindowsCommand reads the PATH key a child process would get when the env has two spellings', () => {
  const env = { Path: `${SHIM_DIR}\\missing`, PATHEXT: '.CMD', PATH: SHIM_DIR };
  assert.equal(resolveWindowsCommand('echoargs', env, shimExists).toLowerCase(), SHIM_FILE.toLowerCase());
});

test('resolveWindowsCommand finds a real shim on disk', { skip: !IS_WINDOWS }, () => {
  withEchoShim((dir, shim) => {
    assert.equal(resolveWindowsCommand('echoargs', { PATH: dir, PATHEXT: '.EXE;.CMD' }).toLowerCase(), shim.toLowerCase());
  });
});

test('exec-runner passes cmd metacharacters through a .cmd shim intact', { skip: !IS_WINDOWS }, () => {
  withEchoShim((_dir, shim) => {
    assert.deepEqual(JSON.parse(execRunnerRun(shim, HOSTILE_ARGS).trim()), HOSTILE_ARGS);
  });
});

test('exec-runner names the requested command, not the escaped cmd line, when a shim fails', { skip: !IS_WINDOWS }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook spawn fail '));
  const shim = path.join(dir, 'fail.cmd');
  fs.writeFileSync(shim, '@echo boom 1>&2\r\n@exit /b 3\r\n');
  try {
    assert.throws(() => execRunnerRun(shim, ['install', 'a b']), (error) => {
      assert.equal(error.message.split('\n')[0], `Command failed: ${shim} install a b`);
      assert.match(error.message, /boom/);
      assert.equal(error.status, 3);
      return true;
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('release-fallback-proof run passes cmd metacharacters through npm-style cmd routing intact', { skip: !IS_WINDOWS }, () => {
  withEchoShim((dir) => {
    // createSpawnInvocation only routes npm/npx through cmd; point a fake npm.cmd at the echo script.
    const fakeNpm = path.join(dir, 'npm.cmd');
    fs.copyFileSync(path.join(dir, 'echoargs.cmd'), fakeNpm);
    assert.equal(createSpawnInvocation(fakeNpm, HOSTILE_ARGS, 'win32').spawnArgs.length, 4);
    const result = fallbackProofRun(fakeNpm, HOSTILE_ARGS, dir);
    assert.equal(result.ok, true, `${result.stderr ?? ''}${result.errorMessage ?? ''}`);
    assert.deepEqual(JSON.parse(result.stdout.trim()), HOSTILE_ARGS);
  });
});

// Pattern guard: `shell: true` joins an args array unquoted (DEP0190), so a spaced or & argument splits or runs a command.
// A single command string (a configured verification or worker command) is the one legitimate use and is listed here.
test('no script passes an args array together with shell: true', () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const roots = ['scripts', 'packages/cli/scripts', 'packages/engine/scripts', 'packages/cli-wrapper/bin', 'packages/node/src'];
  const files = [];
  const walk = (relative) => {
    const absolute = path.join(repoRoot, relative);
    if (!fs.existsSync(absolute)) return;
    if (fs.statSync(absolute).isFile()) {
      files.push(relative);
      return;
    }
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
      if (entry.name !== 'node_modules') walk(`${relative}/${entry.name}`);
    }
  };
  roots.forEach(walk);
  const offenders = files
    .filter((file) => /\.(?:m?js|cjs|ts)$/.test(file) && !/\.test\.(?:m?js|ts)$/.test(file))
    .filter((file) => /\bshell\s*:\s*(?:true|process\.platform)/.test(fs.readFileSync(path.join(repoRoot, file), 'utf8')));
  assert.deepEqual(offenders, []);
});

test('demo-repo-utils run passes cmd metacharacters through a package-manager shim intact', { skip: !IS_WINDOWS }, () => {
  withEchoShim((dir) => {
    fs.copyFileSync(path.join(dir, 'echoargs.cmd'), path.join(dir, 'pnpm.cmd'));
    const env = { ...process.env, PATH: `${dir};${process.env.PATH ?? ''}` };
    const result = demoRun({ cwd: dir, command: 'pnpm', args: HOSTILE_ARGS, env });
    assert.deepEqual(JSON.parse(result.stdout.trim()), HOSTILE_ARGS);
  });
});
