import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { hasRegisteredCommand } from '../commands/index.js';
import { OUT_OPTION_COMMANDS, unsupportedOutOptionMessage, unsupportedSubcommandOutMessage } from './outOption.js';

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));

// Where the repo itself calls the CLI: CI workflows and actions, their scripts, consumer templates, root scripts.
const SCANNED_DIRS = ['.github', 'templates', 'scripts'];
const SCANNED_FILES = ['package.json'];
const SCANNED_EXTENSIONS = new Set(['.yml', '.yaml', '.sh', '.cjs', '.mjs', '.js', '.json']);

const listFiles = (dir: string): string[] => {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules') return [];
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listFiles(full);
    return SCANNED_EXTENSIONS.has(path.extname(entry.name)) && !/\.test\.[cm]?js$/.test(entry.name) ? [full] : [];
  });
};

// `pnpm playbook`, `npx playbook`, `node packages/cli/dist/main.js` and `"${playbook_cli[@]}"`, then global options, then the command.
const SHELL_INVOCATION = /(?:\bplaybook|dist\/main\.js["']?|playbook_cli\[@\]\}["']?)\s+(.*)$/;
const GLOBAL_VALUE_OPTIONS = new Set(['--repo', '--format', '--out']);
// Argument arrays: `['verify', '--json', '--out', file]` or `[...NPX_ARGS, 'plan', '--json', '--out', file]`.
const ARRAY_INVOCATION = /\[\s*(?:\.\.\.[\w.]+,\s*)?'([a-z][a-z-]*)'[^\]]*'--out'/g;

const commandAfterInvocation = (rest: string): string | undefined => {
  const tokens = rest.split(/\s+/).map((token) => token.replace(/^["']|["']$/g, ''));
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!token) continue;
    if (token.startsWith('-')) {
      if (GLOBAL_VALUE_OPTIONS.has(token)) index += 1;
      continue;
    }
    return /^[a-z][a-z-]*$/.test(token) ? token : undefined;
  }
  return undefined;
};

type OutCallSite = { file: string; line: number; command: string };

const findOutCallSites = (): OutCallSite[] => {
  const files = [...SCANNED_DIRS.flatMap((dir) => listFiles(path.join(repoRoot, dir))), ...SCANNED_FILES.map((file) => path.join(repoRoot, file))];
  const sites: OutCallSite[] = [];
  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((text, index) => {
      if (!/--out[\s=]|'--out'/.test(text)) return;
      const relative = path.relative(repoRoot, file).replace(/\\/g, '/');
      const shell = SHELL_INVOCATION.exec(text);
      const shellCommand = shell ? commandAfterInvocation(shell[1]) : undefined;
      if (shellCommand && /--out[\s=]/.test(shell?.[1] ?? '')) sites.push({ file: relative, line: index + 1, command: shellCommand });
      for (const match of text.matchAll(ARRAY_INVOCATION)) sites.push({ file: relative, line: index + 1, command: match[1] });
    });
  }
  return sites;
};

describe('unsupportedOutOptionMessage', () => {
  it('names only registered commands in the --out allowlist', () => {
    for (const command of OUT_OPTION_COMMANDS) {
      expect(hasRegisteredCommand(command), `${command} is not a registered command`).toBe(true);
    }
  });

  it('rejects --out for a command that would ignore it', () => {
    expect(unsupportedOutOptionMessage('rules', ['--out', 'x.json'])).toContain('playbook rules: --out is not supported');
    expect(unsupportedOutOptionMessage('rules', ['--out=x.json'])).toContain('playbook rules: --out is not supported');
  });

  it('rejects --out for commit, which passes its arguments to git and writes no artifact', () => {
    expect(OUT_OPTION_COMMANDS.has('commit')).toBe(false);
    expect(unsupportedOutOptionMessage('commit', ['-m', 'x', '--out', 'x.json'])).toContain('playbook commit: --out is not supported');
  });

  it('accepts --out for allowlisted commands and calls without --out', () => {
    expect(unsupportedOutOptionMessage('deps', ['--out', 'x.json'])).toBeUndefined();
    expect(unsupportedOutOptionMessage('test-triage', ['--json', '--out', 'x.json'])).toBeUndefined();
    expect(unsupportedOutOptionMessage('rules', ['--json'])).toBeUndefined();
  });

  it('names the subcommand when only some subcommands write --out', () => {
    expect(unsupportedSubcommandOutMessage('session', 'show')).toBe(
      'playbook session show: --out is not supported by this subcommand (it writes no JSON artifact). Remove --out; use --json to print its result.'
    );
  });
});

describe('repo --out call sites', () => {
  const sites = findOutCallSites();

  it('finds the CI call sites (scan sanity)', () => {
    const found = new Set(sites.map((site) => `${site.file}:${site.command}`));
    expect(found).toContain('.github/actions/playbook-ci/action.yml:test-triage');
    expect(found).toContain('.github/actions/playbook-ci/action.yml:verify');
    expect(found).toContain('.github/scripts/run-playbook-action.sh:plan');
    expect(found).toContain('scripts/cli-smoke.mjs:query');
    expect(sites.length).toBeGreaterThanOrEqual(15);
  });

  it('only passes --out to commands that write it', () => {
    const unsupported = sites.filter((site) => !OUT_OPTION_COMMANDS.has(site.command)).map((site) => `${site.file}:${site.line} playbook ${site.command}`);
    expect(unsupported).toEqual([]);
  });
});
