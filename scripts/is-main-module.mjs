import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Node resolves symlinks and junctions in the main module's path, so `import.meta.url` is the real file while
// `process.argv[1]` keeps the path as typed. Comparing them unresolved made a script run through a junction or
// symlinked checkout skip its main block and exit 0 having done nothing. Compare both real paths instead.

const realPathOr = (filePath, realpath) => {
  try {
    return realpath(filePath);
  } catch {
    return path.resolve(filePath);
  }
};

/**
 * True when the module at `importMetaUrl` is the script node was started with.
 * `argv1` and `realpath` are injectable so tests can model a junction without one on disk.
 */
export const isMainModule = (importMetaUrl, argv1 = process.argv[1], realpath = fs.realpathSync.native) => {
  if (typeof argv1 !== 'string' || argv1.length === 0) return false;
  return realPathOr(path.resolve(argv1), realpath) === realPathOr(fileURLToPath(importMetaUrl), realpath);
};
