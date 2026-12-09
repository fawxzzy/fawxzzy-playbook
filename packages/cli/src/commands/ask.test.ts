import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ExitCode } from '../lib/cliContract.js';
import { listRegisteredCommands } from './index.js';
import { runAsk } from './ask.js';
import { PROMOTED_PATTERN_KNOWLEDGE_ID, writePromotedPatternKnowledge } from '../../test/fixtures/promotedMemory.js';

const createRepo = (name: string): string => fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));

const writeRepoIndex = (repo: string): void => {
  const indexPath = path.join(repo, '.playbook', 'repo-index.json');
  fs.mkdirSync(path.dirname(indexPath), { recursive: true });
  fs.writeFileSync(
    indexPath,
    JSON.stringify(
      {
        schemaVersion: '1.0',
        framework: 'nextjs',
        language: 'typescript',
        architecture: 'modular-monolith',
        modules: [
          { name: 'users', dependencies: [] },
          { name: 'workouts', dependencies: ['users'] }
        ],
        database: 'supabase',
        rules: ['requireNotesOnChanges']
      },
      null,
      2
    )
  );
};

describe('runAsk', () => {
  it('prints text output for deterministic repository guidance', async () => {
    const repo = createRepo('playbook-cli-ask-text');
    writeRepoIndex(repo);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const exitCode = await runAsk(repo, ['where', 'should', 'a', 'new', 'feature', 'live?'], { format: 'text', quiet: false });

    expect(exitCode).toBe(ExitCode.Success);
    const lines = logSpy.mock.calls.map((call) => String(call[0]));
    expect(lines[0]).toBe('Recommended location: src/features/<feature>');
    expect(lines[1]).toBe('');
    expect(lines[2]).toBe('Reason');
    expect(lines[3]).toContain('modular-monolith architecture');

    logSpy.mockRestore();
  });

  it('prints JSON output contract', async () => {
    const repo = createRepo('playbook-cli-ask-json');
    writeRepoIndex(repo);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const exitCode = await runAsk(repo, ['what', 'architecture', 'does', 'this', 'repo', 'use?'], {
      format: 'json',
      quiet: false
    });

    expect(exitCode).toBe(ExitCode.Success);
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload).toEqual({
      answerability: { state: 'answered-from-trusted-artifact', artifact: '.playbook/repo-index.json' },
      command: 'ask',
      question: 'what architecture does this repo use?',
      mode: 'normal',
      modeInstruction: 'Respond with complete explanations, contextual details, and clear reasoning.',
      answer: 'Architecture: modular-monolith',
      reason: 'Derived from repository index architecture signal. Rule registry signals in the index: requireNotesOnChanges.',
      repoContext: {
        enabled: false,
        sources: []
      },
      scope: {
        diffContext: {
          enabled: false
        }
      },
      context: {
        architecture: 'modular-monolith',
        framework: 'nextjs',
        modules: ['users', 'workouts'],
        riskAwareContext: null,
        sources: [
          { type: 'repo-index', path: '.playbook/repo-index.json' },
          { type: 'repo-graph', path: '.playbook/repo-graph.json' },
          { type: 'architecture-metadata', path: '.playbook/repo-index.json' },
          { type: 'rule-registry', path: '.playbook/repo-index.json' }
        ]
      }
    });

    logSpy.mockRestore();
  });


  it('does not read --format or --out values into the question', async () => {
    const repo = createRepo('playbook-cli-ask-option-values');
    writeRepoIndex(repo);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const exitCode = await runAsk(repo, ['--format', 'json', 'what', 'architecture', '--out', 'ask.json', 'is', 'used?'], {
      format: 'json',
      quiet: false
    });

    expect(exitCode).toBe(ExitCode.Success);
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.question).toBe('what architecture is used?');

    logSpy.mockRestore();
  });

  it('supports module-scoped ask context via --module', async () => {
    const repo = createRepo('playbook-cli-ask-module');
    writeRepoIndex(repo);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const exitCode = await runAsk(repo, ['how', 'does', 'this', 'module', 'work?', '--module', 'workouts'], {
      format: 'json',
      quiet: false,
      module: 'workouts'
    });

    expect(exitCode).toBe(ExitCode.Success);
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.context.module.module.name).toBe('workouts');
    expect(payload.context.module.impact.dependencies).toEqual(['users']);
    expect(payload.context.sources).toContainEqual({ type: 'module', name: 'workouts' });

    logSpy.mockRestore();
  });

  it('fails when required question argument is missing', async () => {
    const repo = createRepo('playbook-cli-ask-args');
    writeRepoIndex(repo);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const exitCode = await runAsk(repo, [], { format: 'text', quiet: false });

    expect(exitCode).toBe(ExitCode.Failure);
    expect(errorSpy).toHaveBeenCalledWith('playbook ask: missing required <question> argument');

    errorSpy.mockRestore();
  });
});

const runRegisteredAsk = async (repo: string, commandArgs: string[], format: 'text' | 'json'): Promise<number> => {
  const command = listRegisteredCommands().find((entry) => entry.name === 'ask');
  const result = await command?.run({ cwd: repo, args: ['ask', ...commandArgs], commandArgs, ci: false, explain: false, format, quiet: false });
  return typeof result === 'number' ? result : (result?.exitCode ?? ExitCode.Failure);
};

describe('ask memory read-back', () => {
  it('hydrates promoted memory with the single --with-memory flag', async () => {
    const repo = createRepo('playbook-cli-ask-with-memory');
    writeRepoIndex(repo);
    writePromotedPatternKnowledge(repo);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const exitCode = await runRegisteredAsk(repo, ['what', 'architecture', 'does', 'workouts', 'use?', '--repo-context', '--with-memory'], 'json');

    expect(exitCode).toBe(ExitCode.Success);
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.question).toBe('what architecture does workouts use?');
    expect(payload.context.memoryKnowledge[0]).toMatchObject({ source: 'promoted', knowledgeId: PROMOTED_PATTERN_KNOWLEDGE_ID, title: 'workouts architecture drift' });
    expect(payload.context.memory).toMatchObject({ available: true, promotedEntries: 1, reason: null });
    expect(payload.context.sources).toContainEqual({ type: 'memory-event', path: '.playbook/pattern-review-queue.json' });
    expect(payload.context.sources).not.toContainEqual({ type: 'memory-event', path: '.playbook/memory/.playbook/pattern-review-queue.json' });

    logSpy.mockRestore();
  });

  it('keeps --with-repo-context-memory working as an alias', async () => {
    const repo = createRepo('playbook-cli-ask-repo-memory-alias');
    writeRepoIndex(repo);
    writePromotedPatternKnowledge(repo);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await runRegisteredAsk(repo, ['what', 'architecture', 'does', 'workouts', 'use?', '--repo-context', '--with-repo-context-memory'], 'json');

    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.context.memoryKnowledge[0]).toMatchObject({ knowledgeId: PROMOTED_PATTERN_KNOWLEDGE_ID });
    expect(payload.context.memory.available).toBe(true);

    logSpy.mockRestore();
  });

  it('reports a missing promoted store in JSON instead of failing or staying silent', async () => {
    const repo = createRepo('playbook-cli-ask-with-memory-missing');
    writeRepoIndex(repo);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const exitCode = await runRegisteredAsk(repo, ['what', 'architecture', 'does', 'this', 'repo', 'use?', '--with-memory'], 'json');

    expect(exitCode).toBe(ExitCode.Success);
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(payload.context.memory.available).toBe(false);
    expect(payload.context.memory.reason).toContain('No promoted memory store at .playbook/memory/knowledge');

    logSpy.mockRestore();
  });

  it('prints the promoted memory state in text mode', async () => {
    const repo = createRepo('playbook-cli-ask-with-memory-text');
    writeRepoIndex(repo);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await runRegisteredAsk(repo, ['what', 'architecture', 'does', 'this', 'repo', 'use?', '--with-memory'], 'text');

    const lines = logSpy.mock.calls.map((call) => String(call[0]));
    expect(lines.at(-1)).toMatch(/^Promoted memory: unavailable\. No promoted memory store at \.playbook\/memory\/knowledge\./);

    logSpy.mockRestore();
  });

  it('documents --with-memory and marks the mode-scoped flags as aliases in help', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await runAsk(process.cwd(), ['--help'], { format: 'text', quiet: false });

    const help = String(logSpy.mock.calls[0]?.[0]);
    expect(help).toContain('--with-memory');
    expect(help).toMatch(/--with-repo-context-memory\s+Alias for --with-memory/);
    expect(help).toMatch(/--with-diff-context-memory\s+Alias for --with-memory/);

    logSpy.mockRestore();
  });
});

describe('command registry', () => {
  it('registers the ask command', () => {
    const command = listRegisteredCommands().find((entry) => entry.name === 'ask');

    expect(command).toBeDefined();
    expect(command?.description).toBe('Answer repository questions from machine-readable intelligence context');
  });
});
