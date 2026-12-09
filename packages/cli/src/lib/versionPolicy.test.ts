import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectPublishableNodePnpmPackages } from './versionPolicy.js';

const roots: string[] = [];
const writeJson = (root: string, relative: string, value: object): void => {
  fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
  fs.writeFileSync(path.join(root, relative), JSON.stringify(value));
};
const makeRepo = (workspaceYaml: string): string => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-version-policy-'));
  roots.push(root);
  writeJson(root, 'package.json', { name: 'root', private: true });
  fs.writeFileSync(path.join(root, 'pnpm-workspace.yaml'), workspaceYaml);
  writeJson(root, 'packages/a/package.json', { name: 'a', version: '1.0.0' });
  writeJson(root, 'packages/legacy/package.json', { name: 'legacy', version: '1.0.0' });
  writeJson(root, 'tools/cli/package.json', { name: 'cli', version: '1.0.0' });
  return root;
};

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

// pnpm-workspace.yaml is parsed by the engine's parsePnpmWorkspacePackages: a trailing comment used to break the
// pattern (no packages found), a `!` exclusion was ignored and an inline `packages: [...]` list was not read.
describe('detectPublishableNodePnpmPackages pnpm-workspace.yaml parsing', () => {
  it('honours trailing comments and ! exclusions in a block list', () => {
    const root = makeRepo("packages: # workspaces\n  - 'packages/*' # all\n  - '!packages/legacy'\nonlyBuiltDependencies:\n  - tools/cli\n");

    expect(detectPublishableNodePnpmPackages(root).map((pkg) => pkg.name)).toEqual(['a']);
  });

  it('reads a block list written at column 0 (valid YAML) and stops at the next key', () => {
    const root = makeRepo("packages:\n- 'packages/*'\n- '!packages/legacy'\n\nonlyBuiltDependencies:\n- tools/cli\n");

    expect(detectPublishableNodePnpmPackages(root).map((pkg) => pkg.name)).toEqual(['a']);
  });

  it('reads an inline packages list', () => {
    const root = makeRepo("packages: ['packages/a', \"tools/*\"]\n");

    expect(detectPublishableNodePnpmPackages(root).map((pkg) => pkg.name)).toEqual(['a', 'cli']);
  });
});
