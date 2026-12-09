import { describe, expect, it } from 'vitest';
import { replayMemoryToCandidates } from '../src/memory/replay.js';
import { parseNoteLessons } from '../src/replay/sourceNoteLessons.js';
import { blockedLane, makeReplayRepo, writeNote, writeRepositoryEvent } from './__fixtures__/replayFunnel.fixture.js';

describe('note lesson parsing', () => {
  it('reads list, bold, numbered, qualified and plain labels and maps each label to a kind', () => {
    const parsed = parseNoteLessons([
      '# Title',
      '- Rule: Always pin the engine version before merging a notes PR.',
      '- Rule (docs lanes): Docs-only lanes still run the managed docs check.',
      '**Pattern:** Stack fixup commits on the lane branch, never on main.',
      '- **Failure Mode**: Red first sha when the snapshot was not regenerated.',
      '- Failure Mode avoided: Stale preview links shared after the deploy moved.',
      '1. Decision: Keep promotion human-only for every knowledge kind.',
      'decisions: lowercase plural labels still count as decisions here.'
    ].join('\n'));

    expect(parsed.lessons.map((lesson) => [lesson.line, lesson.label, lesson.kind, lesson.text])).toEqual([
      [2, 'Rule', 'invariant', 'Always pin the engine version before merging a notes PR.'],
      [3, 'Rule', 'invariant', 'Docs-only lanes still run the managed docs check.'],
      [4, 'Pattern', 'pattern', 'Stack fixup commits on the lane branch, never on main.'],
      [5, 'Failure Mode', 'failure_mode', 'Red first sha when the snapshot was not regenerated.'],
      [6, 'Failure Mode', 'failure_mode', 'Stale preview links shared after the deploy moved.'],
      [7, 'Decision', 'decision', 'Keep promotion human-only for every knowledge kind.'],
      [8, 'Decision', 'decision', 'lowercase plural labels still count as decisions here.']
    ]);
    expect(parsed.ignored).toBe(0);
  });

  it('ignores template lines, too-short lessons, code blocks and prose that merely mentions a label', () => {
    const parsed = parseNoteLessons([
      '- Rule:',
      '- Decisions (delegated to the lane owner):',
      '- Pattern: n/a',
      '```md',
      '- Rule: this example lives inside a fenced code block.',
      '```',
      'The rule here: prose that mentions a label mid-sentence is not a lesson.'
    ].join('\n'));

    expect(parsed.lessons).toEqual([]);
    expect(parsed.ignored).toBe(3);
  });

  it('strips control characters and caps lesson text at 300 characters', () => {
    const parsed = parseNoteLessons(`- Rule: Keep\u0007 lessons\t on one line ${'very long words '.repeat(40)}`);

    expect(parsed.lessons).toHaveLength(1);
    expect(parsed.lessons[0].text.length).toBeLessThanOrEqual(300);
    expect(parsed.lessons[0].text.length).toBeGreaterThan(290);
    expect(parsed.lessons[0].text).toMatch(/^Keep lessons on one line very long words/);
    expect(parsed.lessons[0].text.endsWith('...')).toBe(true);
  });
});

describe('replay funnel: note lessons source', () => {
  it('clusters one rule restated in two note files into an invariant candidate', () => {
    const root = makeReplayRepo();
    writeNote(root, '2026-11-01-alpha.md', ['# Alpha', '', '- Rule: Regenerate contract snapshots before pushing a schema change.']);
    writeNote(root, '2026-11-02-beta.md', ['# Beta', '- Rule: Always regenerate contract snapshots before pushing any schema change.']);
    writeNote(root, 'docs/PLAYBOOK_NOTES.md', ['- Pattern: Unrelated lesson about preview tunnels and phone checks.']);

    const replay = replayMemoryToCandidates(root);

    expect(replay.sources['note-lessons']).toMatchObject({
      paths: ['docs/playbook-notes/*.md', 'docs/PLAYBOOK_NOTES.md'],
      status: 'read',
      filesRead: 3,
      unitsFound: 3,
      unitsIgnored: 0
    });
    expect(replay.candidates).toHaveLength(1);
    expect(replay.candidates[0]).toMatchObject({
      kind: 'invariant',
      source: 'note-lessons',
      sources: ['note-lessons'],
      title: 'Rule: Regenerate contract snapshots before pushing a schema change.',
      summary: 'Regenerate contract snapshots before pushing a schema change. Stated in 2 note files: docs/playbook-notes/2026-11-01-alpha.md, docs/playbook-notes/2026-11-02-beta.md.',
      module: 'docs/playbook-notes',
      ruleId: 'playbook-notes.rule',
      eventCount: 2,
      provenance: [
        { eventId: 'note:docs/playbook-notes/2026-11-01-alpha.md#L3', sourcePath: 'docs/playbook-notes/2026-11-01-alpha.md', runId: null },
        { eventId: 'note:docs/playbook-notes/2026-11-02-beta.md#L2', sourcePath: 'docs/playbook-notes/2026-11-02-beta.md', runId: null }
      ]
    });
    expect(replay.candidates[0].lastSeenAt).toBeUndefined();
    expect(replay.threshold).toMatchObject({ belowThresholdClusters: 1, belowThresholdUnits: 1 });
  });

  it('does not count a lesson repeated inside one note file as recurrence', () => {
    const root = makeReplayRepo();
    writeNote(root, 'solo.md', [
      '- Rule: Regenerate contract snapshots before pushing a schema change.',
      '- Rule: Regenerate contract snapshots before pushing a schema change.'
    ]);

    const replay = replayMemoryToCandidates(root);

    expect(replay.candidates).toEqual([]);
    expect(replay.threshold).toMatchObject({ belowThresholdClusters: 1, belowThresholdUnits: 2 });
  });

  it('joins a lesson with a repository event it restates, which passes the gate on two sources', () => {
    const root = makeReplayRepo();
    writeNote(root, 'fixups.md', ['- Failure Mode: Lane gets blocked on multiple fixup commits.']);
    writeRepositoryEvent(root, blockedLane('evt-lane-1', 'pr-9', 'multiple-fixup-commits'));

    const replay = replayMemoryToCandidates(root);

    expect(replay.candidates).toHaveLength(1);
    expect(replay.candidates[0]).toMatchObject({
      kind: 'failure_mode',
      source: 'note-lessons',
      sources: ['note-lessons', 'repository-events'],
      eventCount: 2
    });
    expect(replay.candidates[0].provenance.map((entry) => entry.eventId)).toEqual(['note:docs/playbook-notes/fixups.md#L1', 'evt-lane-1']);
    expect(replay.candidates[0].summary).toContain('Joined sources: note-lessons (1), repository-events (1).');
  });
});
