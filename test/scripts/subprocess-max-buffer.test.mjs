import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from '../../scripts/exec-runner.mjs';
import { SUBPROCESS_MAX_BUFFER } from '../../scripts/subprocess-max-buffer.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const scriptsDir = path.join(root, 'scripts');

const listScripts = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : listScripts(entryPath);
    return entry.name.endsWith('.mjs') ? [entryPath] : [];
  });

// The text from a call's opening parenthesis to its matching close (string contents are not special-cased; none of
// the scanned calls put an unbalanced parenthesis inside a string).
const callText = (source, openIndex) => {
  let depth = 0;
  for (let index = openIndex; index < source.length; index += 1) {
    if (source[index] === '(') depth += 1;
    if (source[index] === ')') {
      depth -= 1;
      if (depth === 0) return source.slice(openIndex, index + 1);
    }
  }
  return source.slice(openIndex);
};

test('dev scripts share the core subprocess output cap', () => {
  const core = fs.readFileSync(path.join(root, 'packages/core/src/subprocess.ts'), 'utf8');
  assert.match(core, /export const SUBPROCESS_MAX_BUFFER = 64 \* 1024 \* 1024;/);
  assert.equal(SUBPROCESS_MAX_BUFFER, 64 * 1024 * 1024);
});

// Before this cap, exec-runner used Node's 1 MiB default and a larger capture threw ENOBUFS.
test('exec-runner run captures output larger than the 1 MiB default', () => {
  const size = 2 * 1024 * 1024;
  const output = run(process.execPath, ['-e', `process.stdout.write('x'.repeat(${size}))`]);
  assert.equal(output.length, size);
});

test('every captured exec call in scripts/ sets maxBuffer', () => {
  const offenders = [];
  for (const file of listScripts(scriptsDir)) {
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(/\b(?:spawnSync|execFileSync|execSync)\(/g)) {
      const text = callText(source, match.index + match[0].length - 1);
      const notCaptured = /stdio:\s*['"](?:inherit|ignore)['"]/.test(text);
      if (!notCaptured && !text.includes('maxBuffer')) {
        const line = source.slice(0, match.index).split('\n').length;
        offenders.push(`${path.relative(root, file)}:${line}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});
