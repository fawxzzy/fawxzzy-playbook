import fs from 'node:fs';
import path from 'node:path';
import { minimatch } from 'minimatch';
import { loadConfig } from '../config/load.js';
import { compareCodeUnits } from '../util/compareCodeUnits.js';
import { isPlaybookIgnored, parsePlaybookIgnore, type PlaybookIgnoreRule } from './playbookIgnore.js';

/**
 * Opt-in module and test roots for repositories that do not keep code under `src/`
 * (`index.moduleRoots` / `index.testRoots` in playbook.config.json). See docs/REFERENCE/index-module-roots.md.
 *
 * Each entry is a repo-relative folder glob. Globs are expanded one path segment at a time and only
 * ever match directories; `**` is rejected so expansion stays bounded and predictable. Wildcard
 * segments never match dot folders or `node_modules`, and every candidate folder is checked against
 * .playbookignore. Output is sorted by code unit so it is identical on every machine.
 */

export type IndexRootsConfigKey = 'moduleRoots' | 'testRoots';

export type IndexRootsConfig = {
  moduleRoots: string[];
  testRoots: string[];
};

export type ConfiguredModuleRoot = {
  /** Module name: the folder name, or the full repo-relative path when two roots share a folder name. */
  name: string;
  /** Repo-relative POSIX folder path. */
  path: string;
};

const GLOB_MAGIC_RE = /[*?[\]{}()!+@]/;
const WILDCARD_SKIPPED_DIRECTORIES = new Set(['node_modules']);

const fail = (key: IndexRootsConfigKey, entry: unknown, reason: string): never => {
  throw new Error(`playbook index: invalid index.${key} entry ${JSON.stringify(entry)}: ${reason}`);
};

/** Normalize one configured root glob to a repo-relative POSIX pattern, or throw a clear error. */
export const normalizeRootGlob = (key: IndexRootsConfigKey, entry: unknown): string => {
  if (typeof entry !== 'string') {
    return fail(key, entry, 'expected a string.');
  }

  const normalized = entry
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/\/+$/, '');

  if (normalized.length === 0 || normalized === '.') {
    return fail(key, entry, 'the repository root cannot be a root; name a folder.');
  }
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    return fail(key, entry, 'absolute paths are not allowed; use a repo-relative folder.');
  }
  const segments = normalized.split('/');
  if (segments.some((segment) => segment.startsWith('!'))) {
    return fail(key, entry, 'negated globs are not supported; use .playbookignore to exclude folders.');
  }
  if (segments.some((segment) => segment === '..' || segment === '.')) {
    return fail(key, entry, '"." and ".." segments are not allowed.');
  }
  if (segments.some((segment) => segment.includes('**'))) {
    return fail(key, entry, '"**" is not supported; list each folder depth explicitly (for example "apps/*").');
  }

  return normalized;
};

const normalizeRootList = (key: IndexRootsConfigKey, value: unknown): string[] => {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error(`playbook index: index.${key} must be an array of repo-relative folder globs.`);
  }

  return Array.from(new Set(value.map((entry) => normalizeRootGlob(key, entry))));
};

/** Read and validate `index.moduleRoots` / `index.testRoots`. Absent or empty lists mean "not configured". */
export const readIndexRootsConfig = (projectRoot: string): IndexRootsConfig => {
  const { config } = loadConfig(projectRoot);
  const indexConfig = (config as { index?: unknown }).index;
  if (indexConfig === undefined || indexConfig === null) {
    return { moduleRoots: [], testRoots: [] };
  }
  if (typeof indexConfig !== 'object' || Array.isArray(indexConfig)) {
    throw new Error('playbook index: "index" in playbook.config.json must be an object.');
  }

  const record = indexConfig as Record<string, unknown>;
  return {
    moduleRoots: normalizeRootList('moduleRoots', record.moduleRoots),
    testRoots: normalizeRootList('testRoots', record.testRoots)
  };
};

const isDirectory = (absolutePath: string): boolean => {
  try {
    return fs.statSync(absolutePath).isDirectory();
  } catch {
    return false;
  }
};

/** Expand normalized folder globs to existing, non-ignored repo-relative directories (deduped, code-unit sorted). */
export const expandRootGlobs = (
  projectRoot: string,
  globs: readonly string[],
  ignoreRules: PlaybookIgnoreRule[] = parsePlaybookIgnore(projectRoot)
): string[] => {
  const found = new Set<string>();

  for (const glob of globs) {
    let frontier: string[] = [''];
    for (const segment of glob.split('/')) {
      const next: string[] = [];
      for (const parent of frontier) {
        const parentAbsolute = path.join(projectRoot, parent);
        const candidates = GLOB_MAGIC_RE.test(segment)
          ? (() => {
              if (!isDirectory(parentAbsolute)) return [];
              return fs
                .readdirSync(parentAbsolute, { withFileTypes: true })
                .filter((entry) => entry.isDirectory() && !WILDCARD_SKIPPED_DIRECTORIES.has(entry.name))
                .map((entry) => entry.name)
                .filter((name) => minimatch(name, segment, { dot: false }));
            })()
          : [segment];

        for (const name of candidates) {
          const relative = parent.length === 0 ? name : `${parent}/${name}`;
          if (!isDirectory(path.join(projectRoot, relative)) || isPlaybookIgnored(relative, ignoreRules)) {
            continue;
          }
          next.push(relative);
        }
      }
      frontier = next;
      if (frontier.length === 0) break;
    }

    for (const relative of frontier) {
      found.add(relative);
    }
  }

  return Array.from(found).sort(compareCodeUnits);
};

/**
 * Configured module roots with deterministic names: the folder name, unless two or more roots share it,
 * in which case every one of them is named by its full repo-relative path. Sorted by name.
 */
export const resolveConfiguredModuleRoots = (projectRoot: string, globs: readonly string[]): ConfiguredModuleRoot[] => {
  const directories = expandRootGlobs(projectRoot, globs);
  const basenameCounts = new Map<string, number>();
  for (const directory of directories) {
    const basename = path.posix.basename(directory);
    basenameCounts.set(basename, (basenameCounts.get(basename) ?? 0) + 1);
  }

  return directories
    .map((directory) => {
      const basename = path.posix.basename(directory);
      return { name: (basenameCounts.get(basename) ?? 0) > 1 ? directory : basename, path: directory };
    })
    .sort((left, right) => compareCodeUnits(left.name, right.name));
};

/** The root that owns a repo-relative POSIX path: the longest root equal to it or containing it. */
export const findOwningRoot = <T extends { path: string }>(relativePath: string, roots: readonly T[]): T | undefined => {
  let best: T | undefined;
  for (const root of roots) {
    if (relativePath !== root.path && !relativePath.startsWith(`${root.path}/`)) continue;
    if (!best || root.path.length > best.path.length) best = root;
  }
  return best;
};
