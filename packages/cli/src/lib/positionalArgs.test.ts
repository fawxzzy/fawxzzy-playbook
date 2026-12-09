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
