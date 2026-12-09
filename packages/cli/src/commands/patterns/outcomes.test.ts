import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExitCode } from '../../lib/cliContract.js';
import { runPatternsOutcomes } from './outcomes.js';

const fixture = (name: string): string => path.join(process.cwd(), '..', '..', 'tests', 'contracts', name);

const createRepo = (): string => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-patterns-outcomes-'));
  fs.mkdirSync(path.join(repo, '.playbook'), { recursive: true });
  fs.copyFileSync(fixture('pattern-graph.fixture.json'), path.join(repo, '.playbook', 'pattern-graph.json'));
  fs.copyFileSync(fixture('pattern-outcomes.fixture.json'), path.join(repo, '.playbook', 'pattern-outcomes.json'));
  return repo;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('runPatternsOutcomes', () => {
  it('reports outcome signals for the named pattern', () => {
    const repo = createRepo();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(runPatternsOutcomes(repo, ['outcomes', 'pattern.modularity'], { format: 'json', quiet: false })).toBe(ExitCode.Success);
    const payload = JSON.parse(String(logSpy.mock.calls.at(-1)?.[0]));
    expect(payload).toMatchObject({ command: 'patterns', action: 'outcomes', patternId: 'pattern.modularity' });
    expect(payload.signals).toEqual(expect.objectContaining({ attractor: expect.any(Number), fitness: expect.any(Number), strength: expect.any(Number) }));
  });

  // The id was read as commandArgs[1], so `outcomes --format json <id>` looked up a pattern named "--format".
  it('reads the pattern id past an option value', () => {
    const repo = createRepo();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    expect(runPatternsOutcomes(repo, ['outcomes', '--format', 'json', 'pattern.modularity'], { format: 'json', quiet: false })).toBe(ExitCode.Success);
    expect(JSON.parse(String(logSpy.mock.calls.at(-1)?.[0]))).toMatchObject({ patternId: 'pattern.modularity' });
  });

  it('requires a pattern id and names a missing pattern', () => {
    const repo = createRepo();

    expect(() => runPatternsOutcomes(repo, ['outcomes', '--format', 'json'], { format: 'json', quiet: false })).toThrow('requires <patternId>');
    expect(() => runPatternsOutcomes(repo, ['outcomes', 'pattern.none'], { format: 'json', quiet: false })).toThrow('pattern not found: pattern.none');
  });
});
