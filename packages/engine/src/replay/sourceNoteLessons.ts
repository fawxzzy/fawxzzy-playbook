import fs from 'node:fs';
import path from 'node:path';
import type { MemoryCandidateKind } from '../schema/memoryReplay.js';
import { compareText, sanitizeReplayText, stableReplayHash, tokenizeReplayText } from './text.js';
import { emptySourceReport, finalizeSourceReport, type ReplaySourceRead, type ReplayUnit } from './units.js';

export const NOTES_DIRECTORY_RELATIVE_PATH = 'docs/playbook-notes' as const;
export const NOTES_FILE_RELATIVE_PATH = 'docs/PLAYBOOK_NOTES.md' as const;

/** Lessons with fewer meaningful tokens than this ("n/a", "none") are counted as ignored. */
const MIN_LESSON_TOKENS = 3;
const MAX_LISTED_NOTE_FILES = 5;

export type NoteLessonLabel = 'Rule' | 'Pattern' | 'Failure Mode' | 'Decision';

const LABEL_KIND: Record<NoteLessonLabel, MemoryCandidateKind> = {
  Rule: 'invariant',
  Pattern: 'pattern',
  'Failure Mode': 'failure_mode',
  Decision: 'decision'
};

/**
 * `Label: text` at the start of a line, optionally as a list item (`-`, `*`, `+`, `1.`), with bold
 * markers around the label, and a short qualifier before the colon (`Rule (docs lanes):`,
 * `Failure Mode avoided:`, `Failure Mode / Decision:`).
 */
const LESSON_LINE = /^\s*(?:[-*+]|\d+[.)])?\s*(?:\*\*|__)?\s*(rules?|patterns?|failure[ -]modes?|decisions?)\b([^:*_]{0,48}?)\s*(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(.*)$/i;
const FENCE = /^\s*(```|~~~)/;

const toLabel = (raw: string): NoteLessonLabel => {
  const lower = raw.toLowerCase();
  if (lower.startsWith('rule')) return 'Rule';
  if (lower.startsWith('pattern')) return 'Pattern';
  if (lower.startsWith('failure')) return 'Failure Mode';
  return 'Decision';
};

export type NoteLesson = { line: number; label: NoteLessonLabel; kind: MemoryCandidateKind; text: string; tokens: string[] };

/** Extracts labelled lessons from one note file. Note text is data: sanitized, single line, capped. */
export const parseNoteLessons = (content: string): { lessons: NoteLesson[]; ignored: number } => {
  const lessons: NoteLesson[] = [];
  let ignored = 0;
  let inFence = false;
  content.split(/\r?\n/).forEach((rawLine, index) => {
    if (FENCE.test(rawLine)) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;
    const match = LESSON_LINE.exec(rawLine);
    if (!match) return;
    const text = sanitizeReplayText(match[3].replace(/(?:\*\*|__)\s*$/, ''));
    const tokens = tokenizeReplayText(text);
    if (tokens.length < MIN_LESSON_TOKENS) {
      ignored += 1;
      return;
    }
    const label = toLabel(match[1]);
    lessons.push({ line: index + 1, label, kind: LABEL_KIND[label], text, tokens });
  });
  return { lessons, ignored };
};

const listNoteFiles = (projectRoot: string): string[] => {
  const files: string[] = [];
  const notesDir = path.join(projectRoot, NOTES_DIRECTORY_RELATIVE_PATH);
  if (fs.existsSync(notesDir) && fs.statSync(notesDir).isDirectory()) {
    fs.readdirSync(notesDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.md'))
      .map((entry) => `${NOTES_DIRECTORY_RELATIVE_PATH}/${entry.name}`)
      .sort(compareText)
      .forEach((file) => files.push(file));
  }
  if (fs.existsSync(path.join(projectRoot, NOTES_FILE_RELATIVE_PATH))) files.push(NOTES_FILE_RELATIVE_PATH);
  return files;
};

/** Source c: labelled lessons in `docs/playbook-notes/*.md` and `docs/PLAYBOOK_NOTES.md`. */
export const readNoteLessonReplaySource = (projectRoot: string): ReplaySourceRead => {
  const report = emptySourceReport([`${NOTES_DIRECTORY_RELATIVE_PATH}/*.md`, NOTES_FILE_RELATIVE_PATH]);
  const units: ReplayUnit[] = [];

  for (const relativePath of listNoteFiles(projectRoot)) {
    let content: string;
    try {
      content = fs.readFileSync(path.join(projectRoot, relativePath), 'utf8');
    } catch (error) {
      report.skipped.push({ path: relativePath, reason: `unreadable note: ${error instanceof Error ? error.message : String(error)}` });
      continue;
    }
    report.filesRead += 1;
    const parsed = parseNoteLessons(content);
    report.unitsIgnored += parsed.ignored;
    const module = relativePath === NOTES_FILE_RELATIVE_PATH ? NOTES_FILE_RELATIVE_PATH : NOTES_DIRECTORY_RELATIVE_PATH;
    for (const lesson of parsed.lessons) {
      const labelSlug = lesson.label.toLowerCase().replace(/ /g, '-');
      units.push({
        source: 'note-lessons',
        unitId: `note:${relativePath}#L${lesson.line}`,
        sourcePath: relativePath,
        groupKey: `note:${stableReplayHash(lesson.tokens.join(' '))}`,
        recurrenceKey: relativePath,
        runId: null,
        createdAt: null,
        modules: [],
        ruleIds: [],
        kind: lesson.kind,
        title: sanitizeReplayText(`${lesson.label}: ${lesson.text}`),
        summary: lesson.text,
        module,
        ruleId: `playbook-notes.${labelSlug}`,
        failureShape: sanitizeReplayText(`${labelSlug}: ${lesson.tokens.join(' ')}`, 160),
        tokens: lesson.tokens,
        linkIds: [],
        severity: lesson.kind === 'failure_mode' ? 'medium' : 'low',
        recurrenceWeight: 1,
        blastRadius: 1,
        crossModuleSpread: 1,
        ownershipDocsGap: 0,
        novelSuccessfulRemediationSignal: 0
      });
    }
  }

  report.unitsFound = units.length;
  return { source: 'note-lessons', report: finalizeSourceReport(report), units };
};

/** Cluster-level summary: the lesson text plus the distinct note files that state it. */
export const summarizeNoteLessonGroup = (units: ReplayUnit[]): string => {
  const files = [...new Set(units.map((unit) => unit.sourcePath))].sort(compareText);
  const listed = files.slice(0, MAX_LISTED_NOTE_FILES).join(', ');
  const more = files.length > MAX_LISTED_NOTE_FILES ? `, +${files.length - MAX_LISTED_NOTE_FILES} more` : '';
  const noun = files.length === 1 ? 'note file' : 'note files';
  return `${units[0].summary} Stated in ${files.length} ${noun}: ${listed}${more}.`;
};
