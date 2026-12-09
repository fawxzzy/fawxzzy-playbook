import { minimatch } from 'minimatch';

// Changed paths are git-relative POSIX paths, so config patterns are normalised to the same shape:
// backslashes become slashes, and leading `./` or `/` segments are dropped (a leading `!` is kept).
export const normalizeGlobPattern = (pattern: string): string => {
  const negated = pattern.startsWith('!');
  const body = (negated ? pattern.slice(1) : pattern).replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '');
  return negated ? `!${body}` : body;
};

export const matchesAny = (file: string, patterns: string[]): boolean =>
  patterns.some((pattern) => minimatch(file, normalizeGlobPattern(pattern), { dot: true }));
