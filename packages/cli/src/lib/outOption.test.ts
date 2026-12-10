import { describe, expect, it } from 'vitest';
import { hasRegisteredCommand } from '../commands/index.js';
import { OUT_OPTION_COMMANDS, unsupportedOutOptionMessage } from './outOption.js';

describe('unsupportedOutOptionMessage', () => {
  it('names only registered commands in the --out allowlist', () => {
    for (const command of OUT_OPTION_COMMANDS) {
      expect(hasRegisteredCommand(command), `${command} is not a registered command`).toBe(true);
    }
  });

  it('rejects --out for a command that would ignore it', () => {
    expect(unsupportedOutOptionMessage('rules', ['--out', 'x.json'])).toContain('playbook rules: --out is not supported');
  });

  it('accepts --out for allowlisted commands and calls without --out', () => {
    expect(unsupportedOutOptionMessage('deps', ['--out', 'x.json'])).toBeUndefined();
    expect(unsupportedOutOptionMessage('rules', ['--json'])).toBeUndefined();
  });
});
