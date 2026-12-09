import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { expandRootGlobs } from '../src/indexer/moduleRoots.js';
import { matchesAny } from '../src/util/globs.js';
import { classifyChangelogChange } from '../src/release/changelog/classifier.js';

// Pins the `dot` option semantics the engine relies on, so a minimatch major bump cannot silently change matching.
describe('minimatch dot contract', () => {
  it('matchesAny ({ dot: true }) matches dotfiles and dot directories under globstar', () => {
    expect(matchesAny('.github/workflows/ci.yml', ['**/*.yml'])).toBe(true);
    expect(matchesAny('packages/a/.env.example', ['packages/**'])).toBe(true);
    expect(matchesAny('.eslintrc.json', ['*.json'])).toBe(true);
    expect(matchesAny('src/index.ts', ['**/*.yml'])).toBe(false);
  });

  it('expandRootGlobs ({ dot: false }) skips dot directories for wildcard segments but keeps literal ones', () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'minimatch-dot-'));
    try {
      for (const dir of ['packages/alpha', 'packages/.hidden', '.config/tools']) {
        fs.mkdirSync(path.join(repo, ...dir.split('/')), { recursive: true });
      }

      expect(expandRootGlobs(repo, ['packages/*'], [])).toEqual(['packages/alpha']);
      expect(expandRootGlobs(repo, ['*/tools'], [])).toEqual([]);
      expect(expandRootGlobs(repo, ['.config/*'], [])).toEqual(['.config/tools']);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it('changelog classifier ({ dot: true }) applies path rules to dot directories', () => {
    const result = classifyChangelogChange({
      id: '1234567890abcdef',
      shortId: '1234567',
      sourceType: 'commit',
      title: 'adjust settings',
      files: [{ path: '.github/workflows/ci.yml' }]
    });
    expect(result.category).toBe('infra');
    expect(result.reasons).toContain('matched file path pattern ".github/**"');
  });
});
