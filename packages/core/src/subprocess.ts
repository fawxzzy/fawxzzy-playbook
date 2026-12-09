/**
 * Output cap for captured child processes (git listings, test suites, verify commands, workers). Node's default
 * (1 MB) kills the child with ENOBUFS once it prints more, and the step is then reported as failed although it
 * passed, or a swallowed error reads as "no output". This is the one definition: the engine and CLI re-export it.
 */
export const SUBPROCESS_MAX_BUFFER = 64 * 1024 * 1024;
