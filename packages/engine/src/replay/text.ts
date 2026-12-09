import { createHash } from 'node:crypto';

export const MAX_REPLAY_TEXT_LENGTH = 300;

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g;

/** Text read from notes or events is data: one line, trimmed, control characters stripped, capped. */
export const sanitizeReplayText = (value: unknown, maxLength = MAX_REPLAY_TEXT_LENGTH): string => {
  if (typeof value !== 'string') return '';
  const singleLine = value.replace(CONTROL_CHARACTERS, ' ').replace(/\s+/g, ' ').trim();
  if (singleLine.length <= maxLength) return singleLine;
  return `${singleLine.slice(0, maxLength - 3).trimEnd()}...`;
};

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'but', 'by', 'can', 'do', 'does', 'for', 'from', 'has', 'have', 'if', 'in',
  'into', 'is', 'it', 'its', 'of', 'on', 'or', 'so', 'than', 'that', 'the', 'their', 'then', 'there', 'these', 'this', 'those',
  'to', 'was', 'we', 'were', 'when', 'which', 'while', 'with', 'you', 'your'
]);

/** Normalized token set used for deterministic Jaccard clustering (sorted, unique). */
export const tokenizeReplayText = (value: string): string[] => {
  const plain = value
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1 && !STOPWORDS.has(token));
  return [...new Set(plain)].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
};

/** Jaccard similarity of two sorted unique token lists. Empty lists never match. */
export const jaccard = (left: string[], right: string[]): number => {
  if (left.length === 0 || right.length === 0) return 0;
  let shared = 0;
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      shared += 1;
      i += 1;
      j += 1;
    } else if (left[i] < right[j]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return shared / (left.length + right.length - shared);
};

export const stableReplayHash = (value: string, size = 16): string => createHash('sha256').update(value, 'utf8').digest('hex').slice(0, size);

/** Byte-order comparison: deterministic across locales (unlike localeCompare). */
export const compareText = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

export const toRepoRelativePath = (value: string): string => value.replace(/\\/g, '/');
