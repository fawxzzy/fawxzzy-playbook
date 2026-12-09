import { execFileSync } from 'node:child_process';
import path from 'node:path';
import type { WorkflowProviderKind, WorkflowStatusAuthority } from '../contracts/localVerification.js';
import { SUBPROCESS_MAX_BUFFER } from '../subprocess.js';

type GitRef = string;

export type ScmDiffBase = {
  requestedBaseRef?: string;
  baseRef?: string;
  baseSha?: string;
  warning?: string;
};

export type ScmRenameEntry = {
  status: string;
  from: string;
  to: string;
};

export type ScmContext = {
  schemaVersion: '1.0';
  kind: 'playbook-scm-context';
  repoRoot: string;
  provider: {
    kind: WorkflowProviderKind;
    remoteName: string | null;
    remoteUrl: string | null;
    remoteConfigured: boolean;
    optional: true;
    statusAuthority: WorkflowStatusAuthority;
  };
  git: {
    isRepository: boolean;
    branch: string | null;
    detachedHead: boolean;
    headSha?: string;
    headShortSha?: string;
    isShallow: boolean;
  };
  workingTree: {
    dirty: boolean;
    stagedChanges: boolean;
    unstagedChanges: boolean;
    untrackedChanges: boolean;
  };
  diffBase: ScmDiffBase;
  renameSummary: {
    count: number;
    entries: ScmRenameEntry[];
  };
};

const toPosixPath = (value: string): string => value.split(path.sep).join('/');

const git = (repoRoot: string, args: string[]): string =>
  execFileSync('git', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: SUBPROCESS_MAX_BUFFER
  }).trim();

const tryGit = (repoRoot: string, args: string[]): string | undefined => {
  try {
    const output = git(repoRoot, args);
    return output.length > 0 ? output : undefined;
  } catch {
    return undefined;
  }
};

const getMergeBase = (repoRoot: string, baseRef: GitRef, headRef: GitRef): string | undefined =>
  tryGit(repoRoot, ['merge-base', baseRef, headRef]);

const resolveDefaultDiffBase = (repoRoot: string, headRef: GitRef, headSha: string | undefined): ScmDiffBase => {
  const originMainBase = getMergeBase(repoRoot, 'origin/main', headRef);
  if (originMainBase) {
    return { baseRef: 'origin/main', baseSha: originMainBase };
  }

  const mainBase = getMergeBase(repoRoot, 'main', headRef);
  if (mainBase) {
    if (headSha && mainBase === headSha) {
      const previous = tryGit(repoRoot, ['rev-parse', `${headRef}~1`]);
      if (previous) {
        return {
          baseRef: `${headRef}~1`,
          baseSha: previous,
          warning: 'On main; using HEAD~1 for diff base.'
        };
      }
    }

    return { baseRef: 'main', baseSha: mainBase };
  }

  const previous = tryGit(repoRoot, ['rev-parse', `${headRef}~1`]);
  if (previous) {
    return { baseRef: `${headRef}~1`, baseSha: previous };
  }

  return { warning: 'Unable to determine diff base; treating as no changes.' };
};

// Raw `-z` output: no trimming, because leading spaces are significant in porcelain status codes.
const tryGitRaw = (repoRoot: string, args: string[]): string | undefined => {
  try {
    return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: SUBPROCESS_MAX_BUFFER });
  } catch {
    return undefined;
  }
};

// Parses `diff --name-status -z` output (status NUL path NUL [path NUL] ...). -z keeps non-ASCII paths unquoted and
// paths with spaces whole; renames (R) and copies (C) carry two paths.
const parseRenameEntries = (output: string): ScmRenameEntry[] => {
  const tokens = output.split('\0');
  const renames: ScmRenameEntry[] = [];
  for (let index = 0; index < tokens.length; ) {
    const status = tokens[index]?.replace(/^[\r\n]+/, '') ?? '';
    if (!status) {
      index += 1;
      continue;
    }
    const pathCount = status.startsWith('R') || status.startsWith('C') ? 2 : 1;
    const from = tokens[index + 1];
    const to = tokens[index + 2];
    index += 1 + pathCount;
    if (status.startsWith('R') && from && to) {
      renames.push({ status, from: toPosixPath(from), to: toPosixPath(to) });
    }
  }

  const entries = renames.sort((left, right) => {
      const byTo = left.to.localeCompare(right.to);
      if (byTo !== 0) {
        return byTo;
      }
      const byFrom = left.from.localeCompare(right.from);
      if (byFrom !== 0) {
        return byFrom;
      }
      return left.status.localeCompare(right.status);
    });

  return entries;
};

const resolveRenameSummary = (repoRoot: string, baseSha: string | undefined, headRef: GitRef): ScmContext['renameSummary'] => {
  if (!baseSha) {
    return { count: 0, entries: [] };
  }

  const output = tryGitRaw(repoRoot, ['diff', '--name-status', '-z', '--find-renames', `${baseSha}..${headRef}`, '--']) ?? '';
  const entries = parseRenameEntries(output);
  return { count: entries.length, entries };
};

const resolveDirtyState = (repoRoot: string): ScmContext['workingTree'] => {
  const status = tryGitRaw(repoRoot, ['status', '--porcelain', '-z']) ?? '';
  if (!status.replace(/\0/g, '')) {
    return {
      dirty: false,
      stagedChanges: false,
      unstagedChanges: false,
      untrackedChanges: false
    };
  }

  // `XY path` entries separated by NUL; a rename or copy entry is followed by its original path as its own field.
  const fields = status.split('\0');
  const lines: string[] = [];
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index] ?? '';
    if (field.length < 3) {
      continue;
    }
    lines.push(field);
    if (field[0] === 'R' || field[0] === 'C' || field[1] === 'R' || field[1] === 'C') {
      index += 1;
    }
  }
  let stagedChanges = false;
  let unstagedChanges = false;
  let untrackedChanges = false;

  for (const line of lines) {
    const x = line[0] ?? ' ';
    const y = line[1] ?? ' ';
    if (x === '?' && y === '?') {
      untrackedChanges = true;
      continue;
    }

    if (x !== ' ') {
      stagedChanges = true;
    }

    if (y !== ' ') {
      unstagedChanges = true;
    }
  }

  return {
    dirty: stagedChanges || unstagedChanges || untrackedChanges,
    stagedChanges,
    unstagedChanges,
    untrackedChanges
  };
};

const detectProviderKind = (remoteUrl: string | undefined): WorkflowProviderKind => {
  if (!remoteUrl) return 'none';
  const normalized = remoteUrl.toLowerCase();
  if (normalized.includes('github.com')) return 'github';
  if (normalized.includes('gitlab')) return 'gitlab';
  if (normalized.includes('bitbucket')) return 'bitbucket';
  return 'generic-git';
};

const resolveProviderContext = (repoRoot: string): ScmContext['provider'] => {
  const remoteName = tryGit(repoRoot, ['remote']);
  const selectedRemote = remoteName?.split('\n').map((entry) => entry.trim()).find(Boolean) ?? null;
  const remoteUrl = selectedRemote ? tryGit(repoRoot, ['remote', 'get-url', selectedRemote]) ?? null : null;
  const remoteConfigured = Boolean(selectedRemote && remoteUrl);
  return {
    kind: detectProviderKind(remoteUrl ?? undefined),
    remoteName: selectedRemote,
    remoteUrl,
    remoteConfigured,
    optional: true,
    statusAuthority: remoteConfigured ? 'provider-status' : 'not-applicable'
  };
};

export const collectScmContext = (
  repoRoot: string,
  options: {
    baseRef?: string;
    headRef?: GitRef;
  } = {}
): ScmContext => {
  const headRef = options.headRef ?? 'HEAD';
  const isRepository = tryGit(repoRoot, ['rev-parse', '--is-inside-work-tree']) === 'true';
  const normalizedRoot = isRepository
    ? toPosixPath(tryGit(repoRoot, ['rev-parse', '--show-toplevel']) ?? repoRoot)
    : toPosixPath(repoRoot);

  if (!isRepository) {
    return {
      schemaVersion: '1.0',
      kind: 'playbook-scm-context',
      repoRoot: normalizedRoot,
      provider: {
        kind: 'none',
        remoteName: null,
        remoteUrl: null,
        remoteConfigured: false,
        optional: true,
        statusAuthority: 'not-applicable'
      },
      git: {
        isRepository: false,
        branch: null,
        detachedHead: false,
        isShallow: false
      },
      workingTree: {
        dirty: false,
        stagedChanges: false,
        unstagedChanges: false,
        untrackedChanges: false
      },
      diffBase: {
        requestedBaseRef: options.baseRef,
        warning: 'Repository is not a git work tree; skipping diff-based verification checks.'
      },
      renameSummary: {
        count: 0,
        entries: []
      }
    };
  }

  const headSha = tryGit(repoRoot, ['rev-parse', headRef]);
  const branch = tryGit(repoRoot, ['symbolic-ref', '--short', headRef]) ?? null;
  const detachedHead = branch === null;
  const isShallow = (tryGit(repoRoot, ['rev-parse', '--is-shallow-repository']) ?? 'false') === 'true';
  const workingTree = resolveDirtyState(repoRoot);

  const diffBase = options.baseRef
    ? {
        requestedBaseRef: options.baseRef,
        baseRef: options.baseRef,
        baseSha: getMergeBase(repoRoot, options.baseRef, headRef)
      }
    : resolveDefaultDiffBase(repoRoot, headRef, headSha);

  const renameSummary = resolveRenameSummary(repoRoot, diffBase.baseSha, headRef);

  return {
    schemaVersion: '1.0',
    kind: 'playbook-scm-context',
    repoRoot: normalizedRoot,
    provider: resolveProviderContext(repoRoot),
    git: {
      isRepository,
      branch,
      detachedHead,
      headSha,
      headShortSha: headSha ? headSha.slice(0, 12) : undefined,
      isShallow
    },
    workingTree,
    diffBase,
    renameSummary
  };
};
