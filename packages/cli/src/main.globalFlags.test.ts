import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const cliEntrypoint = path.resolve(process.cwd(), 'dist', 'main.js');
const cliPackageVersion = (JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')) as { version: string }).version;
const tempRoots: string[] = [];

const createTempRepo = (prefix: string): string => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempRoots.push(root);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'global-flags-fixture', version: '0.0.0' }, null, 2), 'utf8');
  return root;
};

const runCli = (cwd: string, args: string[]) =>
  spawnSync(process.execPath, [cliEntrypoint, ...args], { cwd, encoding: 'utf8', timeout: 60000 });

const git = (cwd: string, args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

describe('cli global flags', () => {
  afterEach(() => {
    while (tempRoots.length > 0) {
      const root = tempRoots.pop();
      if (root) fs.rmSync(root, { recursive: true, force: true });
    }
  });

  // `void run()` turned an error thrown by a command into an unhandled-rejection stack trace.
  it('reports an error a command throws as one playbook line with exit 1, not a stack trace', () => {
    const repo = createTempRepo('playbook-fatal-error-');
    fs.writeFileSync(path.join(repo, 'playbook.config.json'), '{bad', 'utf8');

    const result = runCli(repo, ['verify']);

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^playbook: .*JSON/m);
    expect(result.stderr).not.toMatch(/^\s+at /m);
  });

  // emitJsonOutput wrote --out before printing, so an unwritable --out gave no JSON on stdout and a fatal exit.
  it.each([
    [['deps', '--json', '--out', 'outdir']],
    [['explain', 'PB001', '--json', '--out', 'outdir']],
    [['ask', 'where is the entrypoint', '--json', '--out', 'outdir']],
    [['graph', '--json', '--out', 'outdir']]
  ])('%j with an unwritable --out still prints JSON, reports the write once and exits non-zero', (args) => {
    const repo = createTempRepo('playbook-json-out-unwritable-');
    fs.mkdirSync(path.join(repo, 'outdir'));

    const result = runCli(repo, args);

    expect(() => JSON.parse(result.stdout)).not.toThrow();
    expect(result.stderr.match(/failed to write JSON artifact/g)).toHaveLength(1);
    expect(result.status).not.toBe(0);
    expect(fs.readdirSync(repo).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  // An unknown policy id threw (exit 1, nothing on stdout, no --out); a top-level string config passed with exit 0.
  it.each([
    [{ verify: { policy: { rules: ['nope.rule'] } } }, ['verify', '--policy', '--json', '--out', 'findings.json'], 'verify.rule.config.invalid', 'nope.rule'],
    ['strict', ['verify', '--json', '--out', 'findings.json'], 'verify.failure.config.invalid', 'the config must be an object']
  ])('verify reports config %j as config.invalid with exit 3 and the normal JSON and --out', (config, args, findingId, text) => {
    const repo = createTempRepo('playbook-verify-config-invalid-');
    fs.writeFileSync(path.join(repo, 'playbook.config.json'), JSON.stringify(config), 'utf8');

    const result = runCli(repo, args);

    expect(result.status).toBe(3);
    const payload = JSON.parse(result.stdout) as { findings: Array<{ id: string; level: string; message: string }> };
    expect(payload.findings).toEqual(expect.arrayContaining([expect.objectContaining({ id: findingId, level: 'error', message: expect.stringContaining(text) })]));
    expect(fs.existsSync(path.join(repo, 'findings.json'))).toBe(true);
  });

  it('verify --policy --format sarif --out writes SARIF for an unknown policy id and exits 3', () => {
    const repo = createTempRepo('playbook-verify-config-sarif-');
    fs.writeFileSync(path.join(repo, 'playbook.config.json'), JSON.stringify({ verify: { policy: { rules: ['nope.rule'] } } }), 'utf8');

    const result = runCli(repo, ['verify', '--policy', '--format', 'sarif', '--out', 'verify.sarif']);

    expect(result.status).toBe(3);
    const sarif = JSON.parse(fs.readFileSync(path.join(repo, 'verify.sarif'), 'utf8')) as { runs: Array<{ results: Array<{ ruleId: string; level: string }> }> };
    expect(sarif.runs[0]?.results).toEqual(expect.arrayContaining([expect.objectContaining({ ruleId: 'config.invalid', level: 'error' })]));
  });

  it.each([['--version'], ['-V']])('%s prints the real package version', (flag) => {
    const result = runCli(process.cwd(), [flag]);

    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(cliPackageVersion);
    expect(cliPackageVersion).not.toBe('0.1.2');
  });

  it('the committed cli-wrapper runtime reads the wrapper package version, which ships in lockstep with the cli', () => {
    const wrapperDir = path.resolve(process.cwd(), '..', 'cli-wrapper');
    const wrapperVersion = (JSON.parse(fs.readFileSync(path.join(wrapperDir, 'package.json'), 'utf8')) as { version: string }).version;
    const runtimeMain = fs.readFileSync(path.join(wrapperDir, 'runtime', 'main.js'), 'utf8');

    expect(wrapperVersion).toBe(cliPackageVersion);
    expect(runtimeMain).toContain("new URL('../package.json', import.meta.url)");
    expect(runtimeMain).not.toContain("'0.1.2'");
  });

  it('records the real package version in the runtime cycle manifest', { timeout: 60000 }, () => {
    const repo = createTempRepo('playbook-cycle-version-');

    const result = runCli(repo, ['rules', '--json']);

    expect(result.status, result.stderr).toBe(0);
    const cyclesRoot = path.join(repo, '.playbook', 'runtime', 'cycles');
    const [cycleId] = fs.readdirSync(cyclesRoot);
    const cycleDir = path.join(cyclesRoot, cycleId);
    const manifestFile = fs.readdirSync(cycleDir).find((name) => name.includes('manifest'));
    expect(manifestFile, `cycle files: ${fs.readdirSync(cycleDir).join(', ')}`).toBeDefined();
    const manifest = JSON.parse(fs.readFileSync(path.join(cycleDir, manifestFile as string), 'utf8')) as { playbook_version?: string };
    expect(manifest.playbook_version).toBe(cliPackageVersion);
  });

  it('passes --version after the command through to the command (changelog append)', { timeout: 60000 }, () => {
    const repo = createTempRepo('playbook-changelog-version-');
    git(repo, ['init', '-q']);
    git(repo, ['config', 'user.email', 'bot@example.com']);
    git(repo, ['config', 'user.name', 'Playbook Bot']);
    git(repo, ['add', '.']);
    git(repo, ['commit', '-q', '-m', 'chore: initial']);
    fs.writeFileSync(path.join(repo, 'feature.txt'), 'x\n', 'utf8');
    git(repo, ['add', '.']);
    git(repo, ['commit', '-q', '-m', 'feat: add feature file']);

    const result = runCli(repo, ['changelog', 'append', '--base', 'HEAD~1', '--version', '1.2.0', '--date', '2026-01-02', '--file', 'CHANGELOG.md']);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim()).not.toBe(cliPackageVersion);
    const changelog = fs.readFileSync(path.join(repo, 'CHANGELOG.md'), 'utf8');
    expect(changelog).toContain('1.2.0');
    expect(changelog).toContain('add feature file');
  });

  it('keeps the success exit code when the runtime observability write throws', { timeout: 60000 }, () => {
    const repo = createTempRepo('playbook-telemetry-failure-');
    fs.mkdirSync(path.join(repo, '.playbook'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.playbook', 'runtime'), 'not a directory\n', 'utf8');

    const result = runCli(repo, ['rules', '--json']);

    expect(result.status, result.stderr).toBe(0);
    expect(() => JSON.parse(result.stdout)).not.toThrow();
  });

  it.each([[['--format', 'json', 'rules']], [['--format=json', 'rules']], [['rules', '--format=json']]])('reads the command and JSON format from %j', { timeout: 60000 }, (cliArgs) => {
    const repo = createTempRepo('playbook-format-before-command-');

    const result = runCli(repo, cliArgs);

    expect(result.status, result.stderr).toBe(0);
    expect(() => JSON.parse(result.stdout)).not.toThrow();
  });

  it.each([
    [['schema', '--format', 'json'], (json: Record<string, unknown>) => expect(Object.keys(json).length).toBeGreaterThan(1)],
    [['security', '--format', 'json', 'baseline', 'summary'], (json: Record<string, unknown>) => expect(json.error ?? '').not.toContain('unsupported subcommand')]
  ])('does not read a --format value as the subcommand: %j', { timeout: 60000 }, (cliArgs, check) => {
    const repo = createTempRepo('playbook-format-before-subcommand-');

    const result = runCli(repo, cliArgs as string[]);

    expect(result.stderr).not.toContain('Usage: playbook schema');
    const json = JSON.parse(result.stdout) as Record<string, unknown>;
    (check as (value: Record<string, unknown>) => void)(json);
  });

  it('leaves an `--out=` / `--format=` value after a pass-through command alone (commit -m "--out=x")', { timeout: 60000 }, () => {
    const repo = createTempRepo('playbook-commit-passthrough-');
    git(repo, ['init', '-q']);
    git(repo, ['config', 'user.email', 'bot@example.com']);
    git(repo, ['config', 'user.name', 'Playbook Bot']);
    git(repo, ['add', '.']);
    git(repo, ['commit', '-q', '-m', 'chore: initial']);
    git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    fs.writeFileSync(path.join(repo, 'feature.txt'), 'x\n', 'utf8');

    const result = runCli(repo, ['commit', '-m', '--out=x', '--format=json']);

    expect(result.status, result.stderr).toBe(0);
    expect(git(repo, ['log', '-1', '--format=%s'])).toBe('--out=x');
    expect(git(repo, ['show', '--name-only', '--format=', 'HEAD']).split(/\r?\n/)).toContain('feature.txt');
  });

  // Flag parsing scanned every argument, so a commit message that looks like a Playbook flag
  // turned on help (`-m "--help"`) or JSON mode (`-m "--json"`) instead of being the message.
  it('does not read a git option value after a pass-through command as a Playbook flag (commit -m "--help")', { timeout: 60000 }, () => {
    const repo = createTempRepo('playbook-commit-message-flag-');
    git(repo, ['init', '-q']);
    git(repo, ['config', 'user.email', 'bot@example.com']);
    git(repo, ['config', 'user.name', 'Playbook Bot']);
    git(repo, ['add', '.']);
    git(repo, ['commit', '-q', '-m', 'chore: initial']);
    git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    fs.writeFileSync(path.join(repo, 'feature.txt'), 'x\n', 'utf8');

    const result = runCli(repo, ['commit', '-m', '--help']);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).not.toContain('Usage: playbook commit');
    expect(git(repo, ['log', '-1', '--format=%s'])).toBe('--help');

    fs.writeFileSync(path.join(repo, 'feature.txt'), 'y\n', 'utf8');
    const jsonResult = runCli(repo, ['commit', '-m', '--json']);

    expect(jsonResult.status, jsonResult.stderr).toBe(0);
    expect(git(repo, ['log', '-1', '--format=%s'])).toBe('--json');
    expect(jsonResult.stdout.trim().startsWith('{')).toBe(false);
  });

  // Only a standalone `-m` was recognised: `-am "--json"` turned on JSON mode and git lost its message.
  it.each([
    [['commit', '-am', '--json'], '--json'],
    [['commit', '-m--json'], '--json'],
    [['commit', '--message=--help'], '--help'],
    [['commit', '-qm', '--ci'], '--ci'],
    [['commit', '-m', 'pathspec run', '--', 'feature.txt'], 'pathspec run']
  ])('hands %j to git unchanged and reads no Playbook flag from it', { timeout: 60000 }, (cliArgs, subject) => {
    const repo = createTempRepo('playbook-commit-cluster-');
    git(repo, ['init', '-q']);
    git(repo, ['config', 'user.email', 'bot@example.com']);
    git(repo, ['config', 'user.name', 'Playbook Bot']);
    fs.writeFileSync(path.join(repo, 'feature.txt'), 'x\n', 'utf8');
    git(repo, ['add', '.']);
    git(repo, ['commit', '-q', '-m', 'chore: initial']);
    git(repo, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    fs.writeFileSync(path.join(repo, 'feature.txt'), 'y\n', 'utf8');

    const result = runCli(repo, cliArgs);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).not.toContain('Usage: playbook commit');
    expect(result.stdout.trim().startsWith('{')).toBe(false);
    expect(git(repo, ['log', '-1', '--format=%s'])).toBe(subject);
  });

  // These commands read args[0] as the subcommand, so a global option between the command and the subcommand
  // (`story --format json list`) was taken as the subcommand.
  it('reads the subcommand after a global option given after the command (story, interop, promote)', { timeout: 60000 }, () => {
    const repo = createTempRepo('playbook-subcommand-after-option-');
    const env = { ...process.env, PLAYBOOK_HOME: repo };
    const run = (args: string[]) => spawnSync(process.execPath, [cliEntrypoint, ...args], { cwd: repo, encoding: 'utf8', timeout: 60000, env });

    const story = run(['story', '--format', 'json', 'list']);
    expect(story.status, story.stdout).toBe(0);
    expect(JSON.parse(story.stdout).command).toBe('story.list');

    const interop = run(['interop', '--format', 'json', 'health']);
    expect(JSON.parse(interop.stdout).subcommand).toBe('health');

    const promote = run(['promote', '--format', 'json', 'pattern-retire']);
    expect(JSON.parse(promote.stdout).error).toContain('missing required <pattern-id>');

    // lanes/workers read the action the same way: the option position must not change the result.
    for (const [command, action] of [['lanes', 'start'], ['workers', 'submit']]) {
      const before = run([command, '--format', 'json', action, 'missing-id']);
      const after = run([command, action, 'missing-id', '--format', 'json']);
      expect({ status: before.status, stdout: before.stdout, stderr: before.stderr }).toEqual({ status: after.status, stdout: after.stdout, stderr: after.stderr });
    }
  });

  it('honours a global --out given before the command (--json --out file index)', { timeout: 60000 }, () => {
    const repo = createTempRepo('playbook-out-before-command-');
    const outFile = path.join(repo, 'out', 'index.json');

    const result = runCli(repo, ['--json', '--out', outFile, 'index']);

    expect(result.status, result.stderr).toBe(0);
    expect(fs.existsSync(outFile)).toBe(true);
    expect((JSON.parse(fs.readFileSync(outFile, 'utf8')) as { artifact?: string }).artifact).toBe('playbook.index');
  });
});
