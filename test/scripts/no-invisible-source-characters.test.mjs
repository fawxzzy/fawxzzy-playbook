import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SOURCE_DIRS = ['packages', 'scripts', 'test', 'tests', 'templates'];
const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.git']);
// Build output committed for the wrapper package; packages/engine/src/runtime is real source and is scanned.
const SKIPPED_PATHS = new Set(['packages/cli-wrapper/runtime']);
const SOURCE_FILE = /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/;

// Private-use, zero-width, bidi control, byte order mark and line/paragraph separator characters render as
// nothing (or reorder text) in a diff, so a reviewer cannot see them. Source writes them as \uXXXX escapes.
const isInvisible = (codePoint) =>
  (codePoint >= 0xe000 && codePoint <= 0xf8ff) ||
  (codePoint >= 0x200b && codePoint <= 0x200f) ||
  (codePoint >= 0x202a && codePoint <= 0x202e) ||
  (codePoint >= 0x2066 && codePoint <= 0x2069) ||
  codePoint === 0x2028 ||
  codePoint === 0x2029 ||
  codePoint === 0xfeff;

const listSourceFiles = (dir) => {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (SKIPPED_DIRS.has(entry.name)) return [];
    const entryPath = path.join(dir, entry.name);
    if (SKIPPED_PATHS.has(path.relative(root, entryPath).split(path.sep).join('/'))) return [];
    if (entry.isDirectory()) return listSourceFiles(entryPath);
    return SOURCE_FILE.test(entry.name) ? [entryPath] : [];
  });
};

// playbookIgnore.ts held ESCAPE_MARK as a raw U+E000, invisible in review.
test('source files write invisible characters as escapes', () => {
  const offenders = [];
  for (const file of SOURCE_DIRS.flatMap((dir) => listSourceFiles(path.join(root, dir)))) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, index) => {
      for (const character of line) {
        const codePoint = character.codePointAt(0);
        if (isInvisible(codePoint)) {
          offenders.push(`${path.relative(root, file)}:${index + 1} U+${codePoint.toString(16).toUpperCase()}`);
          break;
        }
      }
    });
  }
  assert.deepEqual(offenders, []);
});
