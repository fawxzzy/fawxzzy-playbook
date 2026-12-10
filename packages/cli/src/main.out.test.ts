import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

describe('cli --repo with --out json artifacts', () => {
  const scriptPath = path.resolve(process.cwd(), '..', '..', 'scripts', 'run-playbook.mjs');
  let tempRoot = '';
  let targetRepo = '';

  beforeAll(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-external-out-'));
    targetRepo = path.join(tempRoot, 'consumer-repo');
    fs.mkdirSync(path.join(targetRepo, 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(targetRepo, 'package.json'),
      JSON.stringify({ name: 'consumer-repo', version: '0.0.1', scripts: { test: 'echo ok' } }, null, 2),
      'utf8'
    );
    fs.writeFileSync(path.join(targetRepo, 'src', 'index.ts'), 'export const ok = true;\n', 'utf8');
  });

  afterAll(() => {
    if (tempRoot) {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it('writes parseable artifacts for external repo targeting and supports later query reads', { timeout: 45000 }, () => {
    const findingsPath = path.join(targetRepo, '.playbook', 'findings.json');
    const planPath = path.join(targetRepo, '.playbook', 'plan.json');

    execFileSync('node', [scriptPath, '--repo', targetRepo, 'verify', '--json', '--out', findingsPath], {
      cwd: process.cwd(),
      encoding: 'utf8'
    });
    execFileSync('node', [scriptPath, '--repo', targetRepo, 'plan', '--json', '--out', planPath], {
      cwd: process.cwd(),
      encoding: 'utf8'
    });

    expect(() => JSON.parse(fs.readFileSync(findingsPath, 'utf8'))).not.toThrow();
    expect(() => JSON.parse(fs.readFileSync(planPath, 'utf8'))).not.toThrow();

    execFileSync('node', [scriptPath, '--repo', targetRepo, 'index', '--json'], {
      cwd: process.cwd(),
      encoding: 'utf8'
    });

    const queryRaw = execFileSync('node', [scriptPath, '--repo', targetRepo, 'query', 'modules', '--json'], {
      cwd: process.cwd(),
      encoding: 'utf8'
    });
    const queryJson = JSON.parse(queryRaw.slice(queryRaw.indexOf('{')));
    expect(queryJson.command).toBe('query');
    expect(Array.isArray(queryJson.result)).toBe(true);
  });

  it('persists canonical lifecycle artifacts for external repo targeting without --out', { timeout: 45000 }, () => {
    execFileSync('node', [scriptPath, '--repo', targetRepo, 'plan', '--json'], {
      cwd: process.cwd(),
      encoding: 'utf8'
    });
    execFileSync('node', [scriptPath, '--repo', targetRepo, 'apply', '--json'], {
      cwd: process.cwd(),
      encoding: 'utf8'
    });

    const planArtifactPath = path.join(targetRepo, '.playbook', 'plan.json');
    const applyArtifactPath = path.join(targetRepo, '.playbook', 'policy-apply-result.json');
    expect(fs.existsSync(planArtifactPath)).toBe(true);
    expect(fs.existsSync(applyArtifactPath)).toBe(true);

    const planArtifact = JSON.parse(fs.readFileSync(planArtifactPath, 'utf8'));
    expect(planArtifact.command).toBe('plan');

    const applyArtifact = JSON.parse(fs.readFileSync(applyArtifactPath, 'utf8'));
    expect(applyArtifact.kind).toBe('policy-apply-result');
  });

  it('writes raw SARIF artifacts for external repo targeting', { timeout: 45000 }, () => {
    const sarifPath = path.join(targetRepo, '.playbook', 'verify.sarif');

    execFileSync('node', [scriptPath, '--repo', targetRepo, 'verify', '--format', 'sarif', '--out', sarifPath], {
      cwd: process.cwd(),
      encoding: 'utf8'
    });

    const sarif = JSON.parse(fs.readFileSync(sarifPath, 'utf8'));
    expect(sarif.version).toBe('2.1.0');
    expect(Array.isArray(sarif.runs)).toBe(true);
    expect(sarif.runs[0].tool.driver.name).toBe('Playbook Verify');
  });
});

describe('cli --out on commands that write no artifact', () => {
  const scriptPath = path.resolve(process.cwd(), '..', '..', 'scripts', 'run-playbook.mjs');

  it('rejects --out for commit before it runs release sync or stages anything', { timeout: 45000 }, () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-commit-out-'));
    try {
      execFileSync('git', ['init', '-q'], { cwd: repo });
      fs.writeFileSync(path.join(repo, 'untracked.txt'), 'x\n', 'utf8');
      for (const args of [['commit', '-m', 'msg', '--out', 'c.json'], ['--out', 'c.json', 'commit', '-m', 'msg'], ['commit', '-m', 'msg', '--out=c.json']]) {
        let status = 0;
        let stderr = '';
        try {
          execFileSync('node', [scriptPath, '--repo', repo, ...args], { cwd: process.cwd(), encoding: 'utf8', stdio: 'pipe' });
        } catch (error) {
          const failure = error as { status?: number; stderr?: string };
          status = failure.status ?? -1;
          stderr = String(failure.stderr ?? '');
        }
        expect(status, args.join(' ')).toBe(1);
        expect(stderr).toContain('playbook commit: --out is not supported by this command');
      }
      expect(execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' }).trim()).toBe('?? untracked.txt');
      expect(fs.existsSync(path.join(repo, 'c.json'))).toBe(false);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });
});
