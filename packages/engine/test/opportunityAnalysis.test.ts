import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyzeImprovementOpportunities } from '../src/improvement/opportunityAnalysis.js';

const writeFile = (root: string, relativePath: string, content: string): void => {
  fs.mkdirSync(path.dirname(path.join(root, relativePath)), { recursive: true });
  fs.writeFileSync(path.join(root, relativePath), content);
};

describe('analyzeImprovementOpportunities', () => {
  it('does not scan source files listed in .playbookignore', () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-opportunity-ignore-'));
    writeFile(repo, 'packages/cli/src/kept.ts', 'export const kept = 1;\n');
    writeFile(repo, 'packages/cli/src/generated/client.ts', 'export const generated = 1;\n');
    writeFile(repo, 'scripts/vendor/tool.mjs', 'export const vendor = 1;\n');
    writeFile(repo, '.playbookignore', 'packages/cli/src/generated/\nscripts/vendor/\n');

    expect(analyzeImprovementOpportunities(repo).sourceArtifacts.filesScanned).toBe(1);
  });
});
