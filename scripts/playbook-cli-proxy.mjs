#!/usr/bin/env node

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PLAYBOOK_REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const targetRepoRoot = process.cwd();
const forwardedArgs = process.argv.slice(2);

// Same as `pnpm --silent playbook` (root script = node scripts/run-playbook.mjs), without the pnpm hops: on Windows
// pnpm runs the package script through cmd.exe, which expands `%VAR%` inside a forwarded argument even after the
// .cmd shim hop escaped it. Spawning node directly needs no shell, so `ask "a & b"` or `"%PATH%"` arrives verbatim.
const runPlaybookScript = path.join(SCRIPT_DIR, 'run-playbook.mjs');
const result = spawnSync(process.execPath, [runPlaybookScript, '--repo', targetRepoRoot, ...forwardedArgs], {
  cwd: PLAYBOOK_REPO_ROOT,
  stdio: 'inherit',
  env: process.env
});

process.exit(result.status ?? 1);
