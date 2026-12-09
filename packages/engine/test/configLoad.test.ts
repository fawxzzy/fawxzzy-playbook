import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/load.js';
import { defaultConfig } from '../src/config/schema.js';

const roots: string[] = [];
const repoWithConfig = (config: unknown): string => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-config-load-'));
  roots.push(root);
  fs.writeFileSync(path.join(root, 'playbook.config.json'), JSON.stringify(config));
  return root;
};

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

// A non-object `verify`, `verify.rules`, `verify.policy` or `verify.local` used to be spread into the defaults
// and silently ignored (a string even spread its characters in as keys).
describe('loadConfig verify section shape', () => {
  it.each([
    ['verify', { verify: 'strict' }, 'string'],
    ['verify.rules', { verify: { rules: 'requireNotesOnChanges' } }, 'string'],
    ['verify.rules', { verify: { rules: [] } }, 'array'],
    ['verify.policy', { verify: { policy: ['requireNotesOnChanges'] } }, 'array'],
    ['verify.local', { verify: { local: true } }, 'boolean']
  ])('reports a non-object %s and keeps the defaults for it', (key, config, got) => {
    const { config: loaded, issues } = loadConfig(repoWithConfig(config));

    expect(issues).toEqual([
      {
        ruleId: null,
        key,
        message: `playbook.config.json: ${key} must be an object (got ${got}); verify uses the defaults for ${key} until this is fixed.`
      }
    ]);
    expect(loaded.verify.rules).toEqual(defaultConfig.verify.rules);
    expect(loaded.verify.policy).toEqual(defaultConfig.verify.policy);
    expect(loaded.verify.local).toEqual(defaultConfig.verify.local);
    expect(Object.keys(loaded.verify).sort()).toEqual(Object.keys(defaultConfig.verify).sort());
  });

  it('reports no issues for a well-formed verify section', () => {
    const { issues } = loadConfig(repoWithConfig({ verify: { policy: { rules: [] }, rules: { migrationsAppendOnly: [] }, local: { enabled: false } } }));

    expect(issues ?? []).toEqual([]);
  });
});
