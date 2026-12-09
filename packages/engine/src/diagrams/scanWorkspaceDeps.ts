import fs from 'node:fs';
import path from 'node:path';
import { minimatch } from 'minimatch';
import { normalizeGlobPattern } from '../util/globs.js';
import type { DependencyModel, DiagramOptions, WorkspaceNode } from './types.js';
import { toPosixPath } from '../util/paths.js';
import { isPlaybookIgnored, parsePlaybookIgnore } from '../indexer/playbookIgnore.js';

const DEFAULT_EXCLUDES = ['**/node_modules/**', '**/.git/**', '**/dist/**', '**/build/**', '**/.next/**'];

const sortUnique = (values: string[]): string[] => Array.from(new Set(values)).sort((a, b) => a.localeCompare(b));

const readJson = <T>(filePath: string): T | null => {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
};

type RootPackageJson = {
  workspaces?: string[] | { packages?: string[] };
};

type PackageJson = {
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

/** One YAML scalar: a quoted value keeps everything inside the quotes; a plain value ends at ` #` (a comment). */
const readYamlScalar = (raw: string): string => {
  const value = raw.trim();
  const quoted = /^(['"])(.*?)\1/.exec(value);
  if (quoted) return quoted[2];
  return value.replace(/(^|\s)#.*$/, '').trim();
};

/** Split an inline YAML list body (`'a', "b", c`) on commas outside quotes. */
const splitInlineYamlList = (body: string): string[] => {
  const items: string[] = [];
  let current = '';
  let quote: string | null = null;
  for (const char of body) {
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ',') {
      items.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  items.push(current);
  return items.map(readYamlScalar).filter((item) => item.length > 0);
};

/**
 * The `packages` list of pnpm-workspace.yaml, as a block list (`- 'packages/*'`) or an inline list
 * (`packages: ['packages/*']`). Other top-level lists (onlyBuiltDependencies, catalogs) are not workspaces.
 */
export const parsePnpmWorkspacePackages = (content: string): string[] => {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex((line) => /^packages\s*:/.test(line));
  if (start === -1) return [];

  const inline = lines[start].replace(/^packages\s*:/, '').replace(/(^|\s)#.*$/, '').trim();
  if (inline.startsWith('[')) {
    return splitInlineYamlList(inline.replace(/^\[/, '').replace(/\]\s*$/, ''));
  }

  const patterns: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim().length === 0 || line.trim().startsWith('#')) continue;
    // YAML allows the list items at the same column as `packages:`; any other column-0 line is the next key.
    if (!/^\s/.test(line) && !/^-(\s|$)/.test(line)) break;
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (!item) continue;
    const value = readYamlScalar(item[1]);
    if (value.length > 0) patterns.push(value);
  }
  return patterns;
};

const collectWorkspacePatterns = (root: string): string[] => {
  const rootPkg = readJson<RootPackageJson>(path.join(root, 'package.json'));
  const fromPackageJson = Array.isArray(rootPkg?.workspaces)
    ? rootPkg.workspaces
    : rootPkg?.workspaces?.packages ?? [];

  const workspaceYaml = path.join(root, 'pnpm-workspace.yaml');
  const fromPnpm = fs.existsSync(workspaceYaml) ? parsePnpmWorkspacePackages(fs.readFileSync(workspaceYaml, 'utf8')) : [];

  return sortUnique([...fromPackageJson, ...fromPnpm]);
};

const GLOB_CHARS_RE = /[*?[{]/;

const toWorkspaceGlob = (pattern: string): string => toPosixPath(pattern).replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');

const isExcludedPath = (entryPath: string, excludes: string[]): boolean =>
  excludes.some((glob) => minimatch(entryPath, glob, { dot: true }) || minimatch(`${entryPath}/`, glob, { dot: true }));

/**
 * Expand a workspace glob (`packages/*`, `apps/*\/*`, `packages/**`, `packages/plugin-*`) by walking from its
 * static base: depth is bounded by the glob segments (unbounded for `**`), and node_modules, dot folders and
 * excluded folders are never entered.
 */
const expandWorkspacePattern = (root: string, pattern: string, excludes: string[]): string[] => {
  const normalized = toWorkspaceGlob(pattern);
  const segments = normalized.split('/');
  const firstGlobSegment = segments.findIndex((segment) => GLOB_CHARS_RE.test(segment));
  const baseSegments = firstGlobSegment === -1 ? segments : segments.slice(0, firstGlobSegment);
  const maxDepth = segments.includes('**') ? Number.POSITIVE_INFINITY : segments.length - baseSegments.length;
  const baseRelative = baseSegments.join('/');
  const baseDir = path.join(root, baseRelative);
  if (!fs.existsSync(baseDir) || !fs.statSync(baseDir).isDirectory()) return [];

  const matches: string[] = [];
  const walk = (relativeDir: string, depth: number): void => {
    if (depth >= maxDepth) return;
    for (const entry of fs.readdirSync(path.join(root, relativeDir), { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      const entryPath = relativeDir.length > 0 ? `${relativeDir}/${entry.name}` : entry.name;
      if (isExcludedPath(entryPath, excludes)) continue;
      if (minimatch(entryPath, normalized) && fs.existsSync(path.join(root, entryPath, 'package.json'))) {
        matches.push(entryPath);
      }
      walk(entryPath, depth + 1);
    }
  };
  walk(baseRelative, 0);

  return matches;
};

export const discoverWorkspaces = (root: string, options: DiagramOptions = {}): WorkspaceNode[] => {
  const excludes = (options.excludeGlobs ?? DEFAULT_EXCLUDES).map(normalizeGlobPattern);
  const patterns = collectWorkspacePatterns(root);
  // `!pattern` entries exclude workspaces (pnpm and npm/yarn workspaces both support them); they are not folders.
  const negated = patterns.filter((pattern) => pattern.startsWith('!')).map((pattern) => toWorkspaceGlob(pattern.slice(1)));
  const isNegated = (workspacePath: string): boolean => negated.some((pattern) => minimatch(workspacePath, pattern));
  // A workspace inside a .playbookignore path is not part of the repository model (same rule as the indexer and graph walks).
  const ignoreRules = parsePlaybookIgnore(root);

  const workspacePaths = sortUnique(
    patterns
      .filter((pattern) => !pattern.startsWith('!'))
      .flatMap((pattern) => {
        if (GLOB_CHARS_RE.test(pattern)) return expandWorkspacePattern(root, pattern, excludes);
        const literal = toWorkspaceGlob(pattern);
        return fs.existsSync(path.join(root, literal, 'package.json')) ? [literal] : [];
      })
      .filter((workspacePath) => !isNegated(workspacePath) && !isPlaybookIgnored(workspacePath, ignoreRules))
  );

  return workspacePaths.map((workspacePath) => {
    const pkg = readJson<PackageJson>(path.join(root, workspacePath, 'package.json'));
    return {
      path: workspacePath,
      name: pkg?.name ?? workspacePath
    };
  });
};

export const scanWorkspaceDeps = (root: string, options: DiagramOptions = {}): DependencyModel => {
  const workspaces = discoverWorkspaces(root, options);
  const nameByPath = new Map(workspaces.map((workspace) => [workspace.path, workspace.name]));
  const internalNames = new Set(workspaces.map((workspace) => workspace.name));

  const edges = sortUnique(
    workspaces.flatMap((workspace) => {
      const pkg = readJson<PackageJson>(path.join(root, workspace.path, 'package.json'));
      if (!pkg) return [];
      const deps = {
        ...(pkg.dependencies ?? {}),
        ...(pkg.devDependencies ?? {}),
        ...(pkg.peerDependencies ?? {})
      };

      return Object.keys(deps)
        .filter((depName) => internalNames.has(depName))
        .map((depName) => `${workspace.name}->${depName}`);
    })
  ).map((edge) => {
    const [from, to] = edge.split('->');
    return { from, to };
  });

  return {
    workspaces: workspaces
      .map((workspace) => ({ name: nameByPath.get(workspace.path) ?? workspace.name, path: workspace.path }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    edges,
    source: edges.length > 0 ? 'workspace-manifests' : 'none'
  };
};
