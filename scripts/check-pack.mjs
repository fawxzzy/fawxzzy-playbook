import { spawnSync } from 'node:child_process';
import { SUBPROCESS_MAX_BUFFER } from './subprocess-max-buffer.mjs';

// npm is a .cmd shim on Windows: spawning it directly is ENOENT, so go through cmd (fixed literal args).
const [packCommand, packArgs] =
  process.platform === 'win32'
    ? [process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm', 'pack', '--dry-run']]
    : ['npm', ['pack', '--dry-run']];

const result = spawnSync(packCommand, packArgs, {
  cwd: 'packages/cli',
  encoding: 'utf8',
  maxBuffer: SUBPROCESS_MAX_BUFFER
});

const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;

if (result.status !== 0) {
  throw new Error(output || `npm pack --dry-run failed with status ${result.status}`);
}

if (!output.includes('dist/main.js')) {
  throw new Error('npm pack --dry-run missing dist/main.js in packages/cli tarball output');
}

console.log('pack check passed: dist/main.js included');
