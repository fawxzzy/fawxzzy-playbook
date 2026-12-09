import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { generateRepositoryHealth, generatePlanContract } from '../src/index.js';

const tempRepos: string[] = [];

const createRepo = (name: string): string => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));
  tempRepos.push(repo);
  execSync('git init', { cwd: repo, stdio: 'ignore' });
  execSync('git config user.email "playbook@example.com"', { cwd: repo });
  execSync('git config user.name "Playbook Test"', { cwd: repo });
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'artifact-test' }, null, 2));
  return repo;
};

afterEach(() => {
  for (const repo of tempRepos.splice(0, tempRepos.length)) {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

describe('artifact hygiene diagnostics', () => {
  it('detects committed runtime artifacts and suggests deterministic fixes', () => {
    const repo = createRepo('playbook-artifact-hygiene-runtime');
    fs.mkdirSync(path.join(repo, '.playbook'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.playbook', 'repo-index.json'), JSON.stringify({ ok: true }, null, 2));
    fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\n');
    execSync('git add .', { cwd: repo });
    execSync('git commit -m "seed"', { cwd: repo, stdio: 'ignore' });

    const report = generateRepositoryHealth(repo);
    const runtimeFinding = report.artifactHygiene.findings.find((finding) => finding.type === 'runtime-artifact-committed');

    expect(runtimeFinding?.path).toBe('.playbook/repo-index.json');
    expect(report.artifactHygiene.suggestions.map((entry) => entry.id)).toContain('PB013');

    const plan = generatePlanContract(repo);
    expect(plan.tasks.map((task) => task.ruleId)).toContain('PB013');
  }, 20000);

  it('treats committed governance config and contract files under .playbook as intentional, not runtime output', () => {
    const repo = createRepo('playbook-artifact-hygiene-contract');
    const committed = [
      '.playbook/architecture/subsystems.json',
      '.playbook/changelog-config.json',
      '.playbook/version-policy.json',
      '.playbook/managed-surfaces.json',
      '.playbook/.gitignore',
      '.playbook/README.md',
      '.playbook/pr-metadata.json',
      '.playbook/functors/registry.json',
      '.playbook/memory/atlas-knowledge-candidates.json',
      '.playbook/memory/atlas-knowledge-candidate-intake-receipts/intake.v1.json'
    ];
    const stray = ['.playbook/plan.json', '.playbook/repo-index.json', '.playbook/memory/index.json', '.playbook/version-policy.backup.json'];
    for (const file of [...committed, ...stray]) {
      fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
      fs.writeFileSync(path.join(repo, file), JSON.stringify({ ok: true }, null, 2));
    }
    execSync('git add -f .', { cwd: repo });
    execSync('git commit -m "seed"', { cwd: repo, stdio: 'ignore' });

    const report = generateRepositoryHealth(repo);
    const flagged = report.artifactHygiene.findings
      .filter((finding) => finding.type === 'runtime-artifact-committed')
      .map((finding) => finding.path)
      .sort();

    expect(flagged).toEqual([...stray].sort());
    expect(report.artifactHygiene.classification.contract).toEqual(expect.arrayContaining(['.playbook/version-policy.json', '.playbook/architecture/subsystems.json']));
  }, 20000);

  it('only reports frequently modified generated artifacts that are still committed and not contract files', () => {
    const repo = createRepo('playbook-artifact-hygiene-frequency');
    fs.mkdirSync(path.join(repo, '.playbook', 'architecture'), { recursive: true });
    const runtimeFile = path.join(repo, '.playbook', 'plan.json');
    const removedFile = path.join(repo, '.playbook', 'release-plan.json');
    const contractFile = path.join(repo, '.playbook', 'architecture', 'subsystems.json');

    for (let i = 0; i < 5; i += 1) {
      for (const file of [runtimeFile, removedFile, contractFile]) {
        fs.writeFileSync(file, JSON.stringify({ revision: i }, null, 2));
      }
      execSync('git add -f .', { cwd: repo });
      execSync(`git commit -m "revision ${i}"`, { cwd: repo, stdio: 'ignore' });
    }
    execSync('git rm -q --cached .playbook/release-plan.json', { cwd: repo });
    execSync('git commit -m "untrack release plan"', { cwd: repo, stdio: 'ignore' });

    const report = generateRepositoryHealth(repo);
    const frequent = report.artifactHygiene.findings
      .filter((finding) => finding.type === 'frequently-modified-generated-artifact')
      .map((finding) => finding.path);

    expect(frequent).toEqual(['.playbook/plan.json']);
  }, 30000);

  it('flags missing .playbookignore on large repositories', () => {
    const repo = createRepo('playbook-artifact-hygiene-ignore');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });

    for (let i = 0; i < 220; i += 1) {
      const filePath = path.join(repo, 'src', `file-${String(i).padStart(3, '0')}.ts`);
      fs.writeFileSync(filePath, `export const value${i} = ${i};\n`);
    }

    execSync('git add .', { cwd: repo });
    execSync('git commit -m "seed"', { cwd: repo, stdio: 'ignore' });

    const report = generateRepositoryHealth(repo);

    expect(report.artifactHygiene.findings.map((finding) => finding.type)).toContain('missing-playbookignore');
    const pb012 = report.artifactHygiene.suggestions.find((suggestion) => suggestion.id === 'PB012');
    expect(pb012?.entries).toEqual(expect.arrayContaining(['node_modules', 'dist', 'coverage']));
  }, 20000);

  it('applies PB012 by creating .playbookignore with recommended entries', async () => {
    const repo = createRepo('playbook-artifact-hygiene-apply');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });

    for (let i = 0; i < 220; i += 1) {
      fs.writeFileSync(path.join(repo, 'src', `artifact-${i}.ts`), `export const artifact${i} = ${i};\n`);
    }

    execSync('git add .', { cwd: repo });
    execSync('git commit -m "seed"', { cwd: repo, stdio: 'ignore' });

    const plan = generatePlanContract(repo);
    const pb012 = plan.tasks.find((task) => task.ruleId === 'PB012');
    expect(pb012).toBeDefined();

    if (!pb012) {
      return;
    }

    const { applyExecutionPlan } = await import('../src/index.js');
    await applyExecutionPlan(repo, [pb012], { dryRun: false });

    const ignore = fs.readFileSync(path.join(repo, '.playbookignore'), 'utf8');
    expect(ignore).toContain('node_modules');
    expect(ignore).toContain('.git');
    expect(ignore).not.toContain('.playbook/cache');
  }, 20000);

  it('reports already-done PB012/PB013/PB014 tasks as skipped so a second apply succeeds', async () => {
    const repo = createRepo('playbook-artifact-hygiene-rerun');
    fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\n');
    execSync('git add .', { cwd: repo });
    execSync('git commit -m "seed"', { cwd: repo, stdio: 'ignore' });
    const tasks = [
      { id: 'pb012', ruleId: 'PB012', file: '.playbookignore', action: 'Add .playbookignore', autoFix: true },
      { id: 'pb013', ruleId: 'PB013', file: '.gitignore', action: 'Update .gitignore for runtime artifacts', autoFix: true },
      { id: 'pb014', ruleId: 'PB014', file: null, action: 'Move generated artifacts to .playbook runtime storage', autoFix: true }
    ];

    const { applyExecutionPlan } = await import('../src/index.js');
    await applyExecutionPlan(repo, tasks, { dryRun: false });
    const second = await applyExecutionPlan(repo, tasks, { dryRun: false });

    expect(second.results.map((result) => ({ ruleId: result.ruleId, status: result.status }))).toEqual([
      { ruleId: 'PB012', status: 'skipped' },
      { ruleId: 'PB013', status: 'skipped' },
      { ruleId: 'PB014', status: 'skipped' }
    ]);
    for (const result of second.results) {
      expect(result.message, `${result.ruleId} skipped result must explain why`).toMatch(/already|No movable/);
    }
    const gitignoreLines = fs.readFileSync(path.join(repo, '.gitignore'), 'utf8').split(/\r?\n/);
    for (const entry of ['.playbook/repo-index.json', '.playbook/plan.json', '.playbook/verify.json']) {
      expect(gitignoreLines.filter((line) => line === entry), `${entry} written exactly once`).toHaveLength(1);
    }
  }, 20000);

  // PB012's dry run used to answer "applied" without looking, even when .playbookignore needed no change.
  it('PB012 dry run reports skipped when nothing would change and applied when it would, without writing', async () => {
    const repo = createRepo('playbook-artifact-hygiene-pb012-dry');
    execSync('git add .', { cwd: repo });
    execSync('git commit -m "seed"', { cwd: repo, stdio: 'ignore' });
    const task = { id: 'pb012', ruleId: 'PB012', file: '.playbookignore', action: 'Add .playbookignore', autoFix: true };
    const { applyExecutionPlan } = await import('../src/index.js');

    const before = await applyExecutionPlan(repo, [task], { dryRun: true });
    expect(before.results[0]?.status).toBe('applied');
    expect(fs.existsSync(path.join(repo, '.playbookignore'))).toBe(false);
    expect(fs.existsSync(path.join(repo, '.playbook', 'runtime', 'current', 'ignore-apply.json'))).toBe(false);

    await applyExecutionPlan(repo, [task], { dryRun: false });
    const content = fs.readFileSync(path.join(repo, '.playbookignore'), 'utf8');

    const after = await applyExecutionPlan(repo, [task], { dryRun: true });
    expect(after.results[0]).toMatchObject({ status: 'skipped', message: expect.stringMatching(/already/) });
    expect(fs.readFileSync(path.join(repo, '.playbookignore'), 'utf8')).toBe(content);
  }, 20000);

  // Without -z, git quotes non-ASCII paths ("caf\303\251") and trimming changes names, so findings named a path
  // that does not exist and the large-file and frequent-change checks never matched the file.
  it('reports non-ASCII and space-containing artifact paths exactly as tracked', () => {
    const repo = createRepo('playbook-artifact-hygiene-unicode');
    const relative = '.playbook/my café.json';
    fs.mkdirSync(path.join(repo, '.playbook'), { recursive: true });
    fs.writeFileSync(path.join(repo, relative), JSON.stringify({ blob: 'x'.repeat(600_000) }));
    execSync('git add .', { cwd: repo });
    execSync('git commit -m "seed"', { cwd: repo, stdio: 'ignore' });
    for (let index = 0; index < 5; index += 1) {
      fs.writeFileSync(path.join(repo, relative), JSON.stringify({ blob: 'x'.repeat(600_000), index }));
      execSync('git add .', { cwd: repo });
      execSync(`git commit -m "change ${index}"`, { cwd: repo, stdio: 'ignore' });
    }

    const findings = generateRepositoryHealth(repo).artifactHygiene.findings;
    const byType = (type: string) => findings.filter((finding) => finding.type === type).map((finding) => finding.path);

    expect(byType('runtime-artifact-committed')).toEqual([relative]);
    expect(byType('large-generated-json')).toEqual([relative]);
    expect(byType('frequently-modified-generated-artifact')).toEqual([relative]);
  }, 30000);
});
