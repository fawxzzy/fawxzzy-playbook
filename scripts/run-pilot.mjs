#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rawArgs = process.argv.slice(2);
const args = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs;
const targetRepo = args[0];
const passthroughArgs = args.slice(1);

if (!targetRepo) {
  console.error('Usage: pnpm pilot "<target-repo-path>" [--json]');
  process.exit(1);
}

// Same as `pnpm playbook` (root script = node scripts/run-playbook.mjs), without spawning the pnpm.cmd shim:
// Node >=20.12 refuses to spawn a .cmd without a shell on Windows (EINVAL).
const runPlaybookScript = fileURLToPath(new URL('./run-playbook.mjs', import.meta.url));
const result = spawnSync(process.execPath, [runPlaybookScript, 'pilot', '--repo', targetRepo, ...passthroughArgs], {
  stdio: 'inherit'
});

if (typeof result.status === 'number') {
  process.exit(result.status);
}

if (result.error) console.error(result.error.message);
process.exit(1);
