/**
 * Output cap for captured child processes. Node's default (1 MB) kills the child with ENOBUFS once a test suite,
 * verify command or worker prints more, and the step is then reported as failed although it passed.
 */
export const SUBPROCESS_MAX_BUFFER = 64 * 1024 * 1024;
