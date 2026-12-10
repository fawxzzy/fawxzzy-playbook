import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { hasRegisteredCommand } from '../commands/index.js';
import { OUT_OPTION_COMMANDS, subcommandRejectsOut, unsupportedOutOptionMessage, unsupportedSubcommandOutMessage } from './outOption.js';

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
// Argument arrays: `['verify', '--json', '--out', file]`, `['session', 'show', '--out', file]` or `[...NPX_ARGS, 'plan', '--out', file]`.
const ARRAY_INVOCATION = /\[\s*(?:\.\.\.[\w.]+,\s*)?'([a-z][a-z-]*)'(?:\s*,\s*'([a-z][a-z-]*)')?[^\]]*'--out'/g;
const WORD = /^[a-z][a-z-]*$/;

const commandAfterInvocation = (rest: string): { command: string; subcommand?: string } | undefined => {
  const tokens = rest.split(/\s+/).map((token) => token.replace(/^["']|["']$/g, ''));
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!token) continue;
    if (token.startsWith('-')) {
      if (GLOBAL_VALUE_OPTIONS.has(token)) index += 1;
      continue;
    }
    if (!WORD.test(token)) return undefined;
    const next = tokens[index + 1];
    return { command: token, subcommand: next && WORD.test(next) ? next : undefined };
  }
  return undefined;
};

type OutCallSite = { file: string; line: number; command: string; subcommand?: string };

// Shell `\` continuations are joined first, so a call split over lines is read as one; `line` is its first line.
const joinContinuedLines = (text: string): Array<{ line: number; text: string }> => {
  const joined: Array<{ line: number; text: string }> = [];
  let pending: { line: number; text: string } | undefined;
  text.split(/\r?\n/).forEach((raw, index) => {
    const continued = /\\\s*$/.test(raw);
    const part = continued ? raw.replace(/\\\s*$/, ' ') : raw;
    pending = pending ? { line: pending.line, text: `${pending.text} ${part.trim()}` } : { line: index + 1, text: part };
    if (!continued) {
      joined.push(pending);
      pending = undefined;
    }
  });
  if (pending) joined.push(pending);
  return joined;
};

const findOutCallSitesInText = (file: string, contents: string): OutCallSite[] => {
  const sites: OutCallSite[] = [];
  for (const { line, text } of joinContinuedLines(contents)) {
    if (!/--out[\s=]|'--out'/.test(text)) continue;
    const shell = SHELL_INVOCATION.exec(text);
    const call = shell ? commandAfterInvocation(shell[1]) : undefined;
    if (call && /--out[\s=]/.test(shell?.[1] ?? '')) sites.push({ file, line, ...call });
    for (const match of text.matchAll(ARRAY_INVOCATION)) sites.push({ file, line, command: match[1], subcommand: match[2] });
  }
  return sites;
};

const findOutCallSites = (): OutCallSite[] => {
  const files = [...SCANNED_DIRS.flatMap((dir) => listFiles(path.join(repoRoot, dir))), ...SCANNED_FILES.map((file) => path.join(repoRoot, file))];
  return files.flatMap((file) => findOutCallSitesInText(path.relative(repoRoot, file).replace(/\\/g, '/'), fs.readFileSync(file, 'utf8')));
};

/** Call sites that pass `--out` to a command or subcommand that rejects it. */
const unsupportedOutCallSites = (sites: OutCallSite[]): string[] =>
  sites
    .filter((site) => !OUT_OPTION_COMMANDS.has(site.command) || subcommandRejectsOut(site.command, site.subcommand))
    .map((site) => `${site.file}:${site.line} playbook ${[site.command, site.subcommand].filter(Boolean).join(' ')}`);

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

  it('only passes --out to commands and subcommands that write it', () => {
    expect(unsupportedOutCallSites(sites)).toEqual([]);
  });

  it('catches planted offenders: continued lines, rejecting subcommands, argument arrays', () => {
    const fixture = [
      'pnpm playbook status \\',
      '  --json --out c.json',
      'pnpm playbook session show --json --out s.json',
      'node packages/cli/dist/main.js changelog validate --base main \\',
      '  --head HEAD --out v.json',
      "run(['learn', 'doctrine', '--out', 'd.json'])",
      'pnpm playbook session import --in a.txt --out ok.json',
      'pnpm playbook changelog generate --base main --out ok.md',
      "run(['session', 'merge', '--in', 'a', '--in', 'b', '--out', 'ok.json'])"
    ].join('\n');
    expect(unsupportedOutCallSites(findOutCallSitesInText('fixture.yml', fixture))).toEqual([
      'fixture.yml:1 playbook status',
      'fixture.yml:3 playbook session show',
      'fixture.yml:4 playbook changelog validate',
      'fixture.yml:6 playbook learn doctrine'
    ]);
  });

  it('keeps the rejecting-subcommand list in step with the commands', () => {
    expect(subcommandRejectsOut('session', 'show')).toBe(true);
    expect(subcommandRejectsOut('session', 'import')).toBe(false);
    expect(subcommandRejectsOut('changelog', 'generate')).toBe(false);
    expect(subcommandRejectsOut('verify', undefined)).toBe(false);
    expect(subcommandRejectsOut('toString', 'x')).toBe(false);
  });
});
