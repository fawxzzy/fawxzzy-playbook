#!/usr/bin/env node

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createSpawnPlan } from './windows-spawn.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PLAYBOOK_REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const targetRepoRoot = process.cwd();
const forwardedArgs = process.argv.slice(2);

// On Windows pnpm is a .cmd shim: createSpawnPlan routes it through %ComSpec% with each forwarded argument quoted and
// ^-escaped, so `playbook ask "a & b"` reaches the CLI as one argument instead of running `b` as a command.
const commandArgs = ['--silent', 'playbook', '--repo', targetRepoRoot, ...forwardedArgs];
const resolved = createSpawnPlan('pnpm', commandArgs);
const result = spawnSync(resolved.file, resolved.args, {
  cwd: PLAYBOOK_REPO_ROOT,
  stdio: 'inherit',
  env: process.env,
  encoding: 'utf8',
  ...resolved.options
});

process.exit(result.status ?? 1);
