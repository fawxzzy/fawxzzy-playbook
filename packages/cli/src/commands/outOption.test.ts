import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// `--out <file>` used to be accepted and silently ignored by deps, explain, ask and graph.
const cliEntrypoint = path.resolve(process.cwd(), 'dist', 'main.js');
const runCli = (cwd: string, args: string[]) =>
  spawnSync(process.execPath, [cliEntrypoint, ...args], { cwd, encoding: 'utf8', timeout: 60000 });

type Envelope = { artifact: string; checksum: string; data: Record<string, unknown> };

describe('--out on deps, explain, ask and graph', () => {
  let repo = '';

  beforeAll(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-out-option-'));
    fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'out-option-fixture', version: '0.0.0' }), 'utf8');
    fs.mkdirSync(path.join(repo, 'src', 'auth'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'src', 'workouts'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'auth', 'index.ts'), 'export const auth = true;\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'src', 'workouts', 'index.ts'), "import { auth } from '../auth/index';\nexport const w = auth;\n", 'utf8');
    const index = runCli(repo, ['index', '--json']);
    expect(index.status, index.stderr).toBe(0);
  }, 60000);

  afterAll(() => {
    if (repo) fs.rmSync(repo, { recursive: true, force: true });
  });

  it.each([
    ['deps', ['deps', '--json']],
    ['explain', ['explain', 'workouts', '--json']],
    ['ask', ['ask', 'where is auth', '--json']],
    ['graph', ['graph', '--json']],
    ['graph risks', ['graph', 'risks', '--json']]
  ])('%s --json --out writes the printed JSON document as an artifact', { timeout: 60000 }, (name, cliArgs) => {
    const outFile = path.join(repo, 'out', `${name.replace(' ', '-')}.json`);

    const result = runCli(repo, [...cliArgs, '--out', outFile]);

    expect(result.status, result.stderr).toBe(0);
    expect(fs.existsSync(outFile), `${name} did not write ${outFile}`).toBe(true);
    const envelope = JSON.parse(fs.readFileSync(outFile, 'utf8')) as Envelope;
    expect(envelope.artifact).toBe('playbook.artifact');
    expect(envelope.data).toEqual(JSON.parse(result.stdout));
  });

  it('writes the JSON artifact in text mode too and still prints text', { timeout: 60000 }, () => {
    const outFile = path.join(repo, 'out', 'deps-text.json');

    const result = runCli(repo, ['deps', '--out', outFile]);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('Dependencies');
    const envelope = JSON.parse(fs.readFileSync(outFile, 'utf8')) as Envelope;
    expect(Array.isArray(envelope.data.dependencies)).toBe(true);
  });

  // Text-mode `--out` used to be dropped by query, verify, plan and index: one rule now, the JSON artifact is written in any format.
  it.each([
    ['query', ['query', 'modules'], 'playbook.artifact'],
    ['verify', ['verify'], 'playbook.findings'],
    ['plan', ['plan'], 'playbook.plan'],
    ['index', ['index'], 'playbook.index']
  ])('%s writes the JSON artifact in text mode', { timeout: 60000 }, (name, cliArgs, artifact) => {
    const outFile = path.join(repo, 'out', `${name}-text.json`);

    const result = runCli(repo, [...cliArgs, '--out', outFile]);

    expect(fs.existsSync(outFile), `${name} did not write ${outFile}: ${result.stderr}`).toBe(true);
    const envelope = JSON.parse(fs.readFileSync(outFile, 'utf8')) as Envelope;
    expect(envelope.artifact).toBe(artifact);
    expect(typeof envelope.data).toBe('object');
    expect(result.stdout.trim().startsWith('{')).toBe(false);
  });

  it.each([
    ['rules', ['rules']],
    ['rules --json', ['rules', '--json']],
    ['doctor', ['doctor']],
    ['patterns list (text mode)', ['patterns', 'list']],
    ['learn doctrine', ['learn', 'doctrine']]
  ])('%s rejects --out instead of ignoring it', { timeout: 60000 }, (name, cliArgs) => {
    const outFile = path.join(repo, 'out', `rejected-${name.replace(/\W+/g, '-')}.json`);

    const result = runCli(repo, [...cliArgs, '--out', outFile]);

    expect(result.status).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toContain('--out');
    expect(fs.existsSync(outFile)).toBe(false);
  });

  // Value options given before the subcommand used to be read as the subcommand (`graph --depth 1 impact x` ran the summary).
  it('graph reads the subcommand past value options given before it', { timeout: 60000 }, () => {
    const impact = runCli(repo, ['graph', '--depth', '1', 'impact', 'workouts', '--json']);
    expect(impact.status, impact.stderr).toBe(0);
    const impactPayload = JSON.parse(impact.stdout) as { subcommand?: string; depthLimit?: number };
    expect(impactPayload.subcommand).toBe('impact');
    expect(impactPayload.depthLimit).toBe(1);

    const risks = runCli(repo, ['graph', '--limit', '1', 'risks', '--json']);
    expect(risks.status, risks.stderr).toBe(0);
    expect((JSON.parse(risks.stdout) as { subcommand?: string }).subcommand).toBe('risks');
  });
});
