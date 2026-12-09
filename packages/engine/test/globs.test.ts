import { describe, expect, it } from 'vitest';
import { matchesAny, normalizeGlobPattern } from '../src/util/globs.js';
import { requireNotesOnChanges } from '../src/verify/rules/requireNotesOnChanges.js';

describe('matchesAny pattern normalisation', () => {
  it.each([
    ['backslash separators', 'src\\**'],
    ['a leading ./', './src/**'],
    ['a leading /', '/src/**'],
    ['repeated ./ prefixes', '././src/**'],
    ['a leading .\\ with backslashes', '.\\src\\**']
  ])('matches a git-relative path for a pattern written with %s', (_label, pattern) => {
    expect(matchesAny('src/a.ts', [pattern]), `pattern ${pattern} should match src/a.ts`).toBe(true);
    expect(matchesAny('docs/a.md', [pattern]), `pattern ${pattern} should not match docs/a.md`).toBe(false);
  });

  it('keeps a leading negation while normalising the rest of the pattern', () => {
    expect(normalizeGlobPattern('!./src\\gen/**')).toBe('!src/gen/**');
    expect(matchesAny('src/gen/a.ts', ['!./src/gen/**'])).toBe(false);
  });

  it('leaves already-normal patterns unchanged', () => {
    expect(normalizeGlobPattern('src/**/*.ts')).toBe('src/**/*.ts');
    expect(normalizeGlobPattern('.github/workflows/**')).toBe('.github/workflows/**');
    expect(normalizeGlobPattern('../outside/**')).toBe('../outside/**');
  });

  it('triggers requireNotesOnChanges for a Windows-authored whenChanged pattern', () => {
    const failures = requireNotesOnChanges(['src/foo.ts'], [{ whenChanged: ['src\\**'], mustTouch: ['.\\docs\\PLAYBOOK_NOTES.md'] }]);
    expect(failures).toHaveLength(1);
    expect(requireNotesOnChanges(['src/foo.ts', 'docs/PLAYBOOK_NOTES.md'], [{ whenChanged: ['src\\**'], mustTouch: ['.\\docs\\PLAYBOOK_NOTES.md'] }])).toHaveLength(0);
  });
});
