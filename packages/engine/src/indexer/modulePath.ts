import fs from 'node:fs';
import path from 'node:path';
import type { RepositoryIndex } from './repoIndexer.js';
import { isPlaybookIgnored, parsePlaybookIgnore } from './playbookIgnore.js';

type IndexForModulePath = Pick<RepositoryIndex, 'architecture'> & Partial<Pick<RepositoryIndex, 'workspace' | 'modules'>>;

const readIndexedModuleEntryPath = (index: IndexForModulePath, moduleName: string): string | undefined => {
  for (const entry of (index.modules ?? []) as unknown[]) {
    if (entry && typeof entry === 'object') {
      const record = entry as { name?: unknown; path?: unknown };
      if (record.name === moduleName && typeof record.path === 'string' && record.path.length > 0) {
        return record.path;
      }
    }
  }
  return undefined;
};

/**
 * Names of indexed modules that carry their own `path` (opt-in `index.moduleRoots`). Their folder is the
 * only root that owns files: the implicit `src/<name>` convention must not also claim files for them.
 * Empty when `index.moduleRoots` is not configured, so default-mode ownership is unchanged.
 */
export const listIndexedPathModules = (index: Partial<Pick<RepositoryIndex, 'modules'>>): Set<string> => {
  const names = new Set<string>();
  for (const entry of (Array.isArray(index.modules) ? index.modules : []) as unknown[]) {
    if (entry && typeof entry === 'object') {
      const record = entry as { name?: unknown; path?: unknown };
      if (typeof record.name === 'string' && record.name.length > 0 && typeof record.path === 'string' && record.path.length > 0) {
        names.add(record.name);
      }
    }
  }
  return names;
};

/**
 * Repo-relative folder an indexed module lives in. A module from opt-in `index.moduleRoots` carries its
 * own `path` in the index and that wins. Modular-monolith feature modules live in `src/features/<name>`
 * (a feature also wins over a same-named top-level `src/<name>`, matching the indexer); every other
 * module keeps the `src/<name>` label, including workspace packages.
 */
export const resolveIndexedModulePath = (projectRoot: string, index: IndexForModulePath, moduleName: string): string => {
  const indexedPath = readIndexedModuleEntryPath(index, moduleName);
  if (indexedPath) {
    return indexedPath;
  }

  const isWorkspaceModule = (index.workspace ?? []).some((entry) => entry.name === moduleName);
  if (index.architecture === 'modular-monolith' && !isWorkspaceModule) {
    const featureRelativePath = `src/features/${moduleName}`;
    const featureAbsolutePath = path.join(projectRoot, 'src', 'features', moduleName);
    if (
      fs.existsSync(featureAbsolutePath) &&
      fs.statSync(featureAbsolutePath).isDirectory() &&
      !isPlaybookIgnored(featureRelativePath, parsePlaybookIgnore(projectRoot))
    ) {
      return featureRelativePath;
    }
  }

  return `src/${moduleName}`;
};

/**
 * Module name to repo-relative folder map used to decide which module owns a changed or named file.
 * Workspace packages map to their workspace path; every indexed module maps to its indexed path
 * (`index.moduleRoots`), its `src/features/<name>` folder, or `src/<name>`.
 */
export const resolveIndexedModuleRoots = (
  projectRoot: string,
  index: Partial<Pick<RepositoryIndex, 'architecture' | 'workspace' | 'modules'>>
): Record<string, string> => {
  const roots: Record<string, string> = {};
  const workspace = Array.isArray(index.workspace) ? index.workspace : [];
  for (const entry of workspace) {
    if (typeof entry?.name === 'string' && typeof entry?.path === 'string') {
      roots[entry.name] = entry.path;
    }
  }

  const architecture = typeof index.architecture === 'string' ? index.architecture : '';
  for (const entry of (Array.isArray(index.modules) ? index.modules : []) as unknown[]) {
    const name = typeof entry === 'string' ? entry : (entry as { name?: unknown } | null)?.name;
    if (typeof name !== 'string' || name.length === 0) continue;
    const indexedPath = readIndexedModuleEntryPath({ architecture, modules: index.modules }, name);
    if (indexedPath) {
      roots[name] = indexedPath;
    } else if (!Object.prototype.hasOwnProperty.call(roots, name)) {
      roots[name] = resolveIndexedModulePath(projectRoot, { architecture, workspace }, name);
    }
  }

  return roots;
};
