// Global options whose next argument is a value. Their values are never subcommands or positionals:
// `playbook release --format json plan` must read `plan`, not `json`.
export const GLOBAL_VALUE_OPTIONS = ['--format', '--out'] as const;

/** Non-option arguments, skipping the value after each global value option and each extra command value option. */
export const positionalArgs = (args: readonly string[], valueOptions: readonly string[] = []): string[] => {
  const skip = new Set<string>([...GLOBAL_VALUE_OPTIONS, ...valueOptions]);
  const positionals: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (skip.has(arg)) {
      index += 1;
      continue;
    }
    if (!arg.startsWith('-')) positionals.push(arg);
  }
  return positionals;
};

/** Index of the first non-option argument (the subcommand), or -1; skips option values as `positionalArgs` does. */
export const firstPositionalIndex = (args: readonly string[], valueOptions: readonly string[] = []): number => {
  const skip = new Set<string>([...GLOBAL_VALUE_OPTIONS, ...valueOptions]);
  for (let index = 0; index < args.length; index += 1) {
    if (skip.has(args[index])) {
      index += 1;
      continue;
    }
    if (!args[index].startsWith('-')) return index;
  }
  return -1;
};

/** First non-option argument (the subcommand), skipping option values as `positionalArgs` does. */
export const firstPositionalArg = (args: readonly string[], valueOptions: readonly string[] = []): string | undefined => {
  const index = firstPositionalIndex(args, valueOptions);
  return index >= 0 ? args[index] : undefined;
};

/** The arguments with the subcommand removed, keeping options given before it (`--format json baseline summary`). */
export const withoutFirstPositional = (args: readonly string[], valueOptions: readonly string[] = []): string[] => {
  const index = firstPositionalIndex(args, valueOptions);
  return index >= 0 ? [...args.slice(0, index), ...args.slice(index + 1)] : [...args];
};
