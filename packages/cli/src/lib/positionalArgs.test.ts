import { describe, expect, it } from 'vitest';
import { firstPositionalArg, positionalArgs, withoutFirstPositional } from './positionalArgs.js';

describe('positionalArgs', () => {
  it('skips the values of the global --format and --out options', () => {
    expect(firstPositionalArg(['--format', 'json', 'plan'])).toBe('plan');
    expect(firstPositionalArg(['--out', 'x.json', '--json', 'baseline', 'summary'])).toBe('baseline');
    expect(positionalArgs(['compare', '--out', 'x.json', 'a', 'b', '--format', 'json'])).toEqual(['compare', 'a', 'b']);
  });

  it('skips the values of extra command value options', () => {
    expect(positionalArgs(['compare', '--days', '30', 'a', 'b'], ['--days'])).toEqual(['compare', 'a', 'b']);
  });

  it('removes only the subcommand, keeping options given before it', () => {
    expect(withoutFirstPositional(['--format', 'json', 'baseline', 'summary'])).toEqual(['--format', 'json', 'summary']);
    expect(withoutFirstPositional(['--json'])).toEqual(['--json']);
  });

  it('returns undefined when there is no positional', () => {
    expect(firstPositionalArg(['--json', '--format', 'json'])).toBeUndefined();
    expect(firstPositionalArg(['--format'])).toBeUndefined();
  });
});

describe('subcommand value options given before the subcommand', () => {
  it('reads the subcommand past each command value option list', async () => {
    const { PATTERNS_VALUE_OPTIONS } = await import('../commands/patterns/valueOptions.js');
    const { KNOWLEDGE_VALUE_OPTIONS } = await import('../commands/knowledge/shared.js');
    expect(firstPositionalArg(['--limit', '5', 'list'], PATTERNS_VALUE_OPTIONS)).toBe('list');
    expect(positionalArgs(['outcomes', '--repo', 'r', 'p1'], PATTERNS_VALUE_OPTIONS)).toEqual(['outcomes', 'p1']);
    expect(firstPositionalArg(['--limit', '5', 'list'], KNOWLEDGE_VALUE_OPTIONS)).toBe('list');
  });
});
