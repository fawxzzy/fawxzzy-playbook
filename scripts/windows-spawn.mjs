import fs from 'node:fs';
import path from 'node:path';

// Spawning a Windows batch shim (pnpm.cmd, npm.cmd, node_modules/.bin/vitest.cmd) needs cmd.exe, and cmd.exe parses
// the command line itself: `&`, `|`, `%VAR%`, `^`, `<`, `>` in an argument would run commands, expand variables or
// vanish. The spawn `shell` option with an args array joins them unquoted (and is deprecated, DEP0190). This builds the cmd
// line by hand: MSVCRT-quote each argument, then ^-escape cmd metacharacters, twice for batch files because cmd
// parses the `%*` line inside the shim again (the cross-spawn approach).

const CMD_META_CHARS = /([()\][%!^"`<>&|;, *?])/g;

const quoteForMsvcrt = (value) => {
  const escaped = String(value)
    .replace(/(\\*)"/g, '$1$1\\"')
    .replace(/(\\*)$/, '$1$1');
  return `"${escaped}"`;
};

export const escapeCmdArgument = (value, doubleEscape) => {
  const once = quoteForMsvcrt(value).replace(CMD_META_CHARS, '^$1');
  return doubleEscape ? once.replace(CMD_META_CHARS, '^$1') : once;
};

const escapeCmdCommand = (value) => String(value).replace(CMD_META_CHARS, '^$1');

// Windows env names are case-insensitive. When an env object holds two spellings (`{ ...process.env, PATH }` keeps the
// inherited `Path`), Node gives the child the key that sorts first, so read that same key.
const readEnv = (env, name) => {
  const key = Object.keys(env)
    .filter((candidate) => candidate.toLowerCase() === name.toLowerCase())
    .sort()[0];
  return key ? env[key] : undefined;
};

// Resolve a bare command name the way cmd.exe would (PATH x PATHEXT); a path or a name with an extension is kept.
// `exists` is a parameter so the lookup can be tested with Windows paths on any host.
export const resolveWindowsCommand = (command, env = process.env, exists = fs.existsSync) => {
  if (/[\\/]/.test(command) || path.win32.extname(command) !== '') {
    return command;
  }
  const extensions = (readEnv(env, 'PATHEXT') ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  for (const dir of (readEnv(env, 'PATH') ?? '').split(';').filter(Boolean)) {
    for (const extension of extensions) {
      const candidate = path.win32.join(dir, `${command}${extension}`);
      if (exists(candidate)) {
        return candidate;
      }
    }
  }
  return command;
};

const SHIM_NAMES = new Set(['pnpm', 'npm', 'npx', 'yarn', 'corepack']);

// Returns what to pass to spawn/spawnSync/execFileSync: `{ file, args, options }`, where options must be spread into
// the call (it carries windowsVerbatimArguments for the cmd route).
export const createSpawnPlan = (command, args = [], { platform = process.platform, env = process.env, comspec } = {}) => {
  if (platform !== 'win32') {
    return { file: command, args, options: {} };
  }

  const resolved = resolveWindowsCommand(command, env);
  const isBatch = /\.(cmd|bat)$/i.test(resolved);
  // An unresolved package-manager name still goes through cmd so cmd reports "not recognized" instead of ENOENT.
  const viaCmd = isBatch || (resolved === command && SHIM_NAMES.has(command.toLowerCase()));
  if (!viaCmd) {
    return { file: command, args, options: {} };
  }

  const line = [escapeCmdCommand(resolved), ...args.map((arg) => escapeCmdArgument(arg, isBatch || SHIM_NAMES.has(command.toLowerCase())))].join(' ');
  return {
    file: comspec ?? readEnv(env, 'ComSpec') ?? 'cmd.exe',
    args: ['/d', '/s', '/c', `"${line}"`],
    options: { windowsVerbatimArguments: true }
  };
};
