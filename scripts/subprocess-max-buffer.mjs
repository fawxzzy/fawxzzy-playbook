// Captured child output above Node's 1 MiB default makes spawnSync fail with ENOBUFS and truncate stdout, which a
// script can misread as the command's real result. Dev scripts cannot import the built core package, so this mirrors
// SUBPROCESS_MAX_BUFFER in packages/core/src/subprocess.ts; keep the two equal.
export const SUBPROCESS_MAX_BUFFER = 64 * 1024 * 1024;
