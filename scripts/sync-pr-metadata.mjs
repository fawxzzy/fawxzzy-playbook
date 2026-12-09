#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const warn = (message) => {
  console.warn(`sync-pr-metadata: warning: ${message}`);
};

// The PR must be named: `gh pr edit` with no number edits the current branch's PR, and committed metadata
// left over from an earlier branch would overwrite that PR's title and body. `pnpm pr:sync-metadata -- 42`
// can pass a literal `--` before the number, so one leading `--` is skipped.
export const parsePrNumberArg = (argv) => {
  const args = argv[0] === '--' ? argv.slice(1) : argv;
  const prNumber = args[0];
  return typeof prNumber === 'string' && /^[1-9][0-9]*$/.test(prNumber) ? prNumber : undefined;
};

const main = () => {
  const repoRoot = process.cwd();
  const metadataPath = path.join(repoRoot, '.playbook', 'pr-metadata.json');

  const prNumber = parsePrNumberArg(process.argv.slice(2));
  if (!prNumber) {
    warn('pass the PR number to update (pnpm pr:sync-metadata <number>); nothing synced');
    return;
  }

  if (!fs.existsSync(metadataPath)) {
    warn(`missing ${path.relative(repoRoot, metadataPath)}; nothing to sync`);
    return;
  }

  let metadata;
  try {
    metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
  } catch (error) {
    warn(`invalid JSON in ${path.relative(repoRoot, metadataPath)} (${error.message})`);
    return;
  }

  const suggestedTitle = typeof metadata.suggestedTitle === 'string' ? metadata.suggestedTitle.trim() : '';
  const snippet =
    typeof metadata.suggestedBodySnippet === 'string'
      ? metadata.suggestedBodySnippet.trim()
      : Array.isArray(metadata.bodySections)
        ? metadata.bodySections
            .filter((section) => typeof section === 'string' && section.trim())
            .join('\n\n')
        : '';

  if (!suggestedTitle || !snippet) {
    warn('pr metadata is missing suggestedTitle or suggestedBodySnippet/bodySections; nothing to sync');
    return;
  }

  try {
    execFileSync('gh', ['pr', 'edit', prNumber, '--title', suggestedTitle, '--body', snippet], {
      cwd: repoRoot,
      stdio: 'inherit'
    });
    console.log(`sync-pr-metadata: updated PR #${prNumber} title/body from .playbook/pr-metadata.json`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    warn(`unable to update PR #${prNumber} metadata via gh CLI (${message}); continuing without failure`);
  }
};

// Run only when executed directly, so tests can import parsePrNumberArg without touching GitHub.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
  process.exit(0);
}
